// Запись резервного видео финальной версии (до 3 минут) по маршруту защиты — субтитры, курсор, 1920×1080.
// Необязательный инструмент для материалов сдачи; приложению он не нужен.
//
//   npm start                                   (в соседнем терминале)
//   npm i --no-save playwright-core             (один раз; браузер — установленный Microsoft Edge)
//   node scripts/record-demo.cjs http://localhost:5173/dispatch.html materials
//   ffmpeg -f concat -safe 0 -i materials/list.txt -vf "fps=30,format=yuv420p" -c:v libx264 -crf 26 -preset slow -movflags +faststart docs/video/greentech-final-demo.mp4
const { chromium } = require('playwright-core');

const CSS = `
#rec-cap { position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 9999;
  background: rgba(18,20,18,.94); color: #f4f3ee; font: 600 25px/1.35 'Segoe UI', sans-serif; padding: 16px 28px;
  border-radius: 12px; max-width: 1400px; text-align: center; box-shadow: 0 14px 40px rgba(0,0,0,.35);
  border-left: 6px solid #ff4d12; transition: opacity .35s; }
#rec-cap small { display:block; font-weight: 500; font-size: 18px; color: #b8bbb2; margin-top: 4px; }
#rec-cursor { position: fixed; z-index: 10000; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%;
  background: rgba(255,77,18,.35); border: 3px solid #ff4d12; pointer-events: none; left: 960px; top: 540px;
  transition: left .7s cubic-bezier(.22,.7,.1,1), top .7s cubic-bezier(.22,.7,.1,1), transform .15s; }
#rec-cursor.click { transform: scale(.6); background: rgba(255,77,18,.8); }
#rec-card { position: fixed; inset: 0; z-index: 9998; display: grid; place-items: center; background: rgba(18,20,18,.92);
  color: #f2f1ec; font-family: 'Segoe UI', sans-serif; text-align: center; transition: opacity .6s; }
#rec-card h1 { font: 600 84px/1.02 'Bahnschrift SemiCondensed', Bahnschrift, sans-serif; margin: 0; }
#rec-card p { font-size: 28px; color: #c9cbc3; margin: 22px 0 0; }
#rec-card .bar { width: 110px; height: 10px; background: #ff4d12; margin: 0 auto 34px; }
`;

(async () => {
  const [url, outDir] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'msedge' });
  const fs = require('fs');
  const path = require('path');
  const framesDir = path.join(outDir, 'frames');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const frames = [];
  let cdp = null;
  const startRec = async () => {
    cdp = await context.newCDPSession(page);
    cdp.on('Page.screencastFrame', async (f) => {
      const name = String(frames.length).padStart(6, '0') + '.jpg';
      fs.writeFileSync(path.join(framesDir, name), Buffer.from(f.data, 'base64'));
      frames.push({ name, t: f.metadata.timestamp });
      try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  };
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.addStyleTag({ content: CSS });
  await page.evaluate(() => {
    const c = document.createElement('div'); c.id = 'rec-cap'; c.style.opacity = 0; document.body.append(c);
    const k = document.createElement('div'); k.id = 'rec-cursor'; document.body.append(k);
  });
  await startRec();
  // «тик» раз в 100 мс, чтобы статичные паузы тоже давали кадры
  await page.evaluate(() => { const t = document.createElement('div'); t.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01;z-index:1'; document.body.append(t); setInterval(() => { t.style.background = t.style.background === 'red' ? 'blue' : 'red'; }, 100); });
  const wait = (ms) => page.waitForTimeout(ms);
  const cap = async (text, sub = '') => {
    await page.evaluate(([t, s]) => {
      const c = document.getElementById('rec-cap');
      c.innerHTML = t + (s ? `<small>${s}</small>` : '');
      c.style.opacity = 1;
    }, [text, sub]);
  };
  const hideCap = () => page.evaluate(() => (document.getElementById('rec-cap').style.opacity = 0));
  const card = async (title, sub, ms) => {
    await page.evaluate(([t, s]) => {
      const d = document.createElement('div'); d.id = 'rec-card';
      d.innerHTML = `<div><div class="bar"></div><h1>${t}</h1><p>${s}</p></div>`; document.body.append(d);
    }, [title, sub]);
    await wait(ms);
    await page.evaluate(() => { const d = document.getElementById('rec-card'); d.style.opacity = 0; setTimeout(() => d.remove(), 700); });
    await wait(700);
  };
  const point = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error('нет элемента ' + selector);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.evaluate(([x, y]) => { const k = document.getElementById('rec-cursor'); k.style.left = x + 'px'; k.style.top = y + 'px'; }, [x, y]);
    await wait(800);
    await page.mouse.move(x, y);
    return { x, y };
  };
  const click = async (selector) => {
    await point(selector);
    await page.evaluate(() => document.getElementById('rec-cursor').classList.add('click'));
    await page.click(selector);
    await wait(160);
    await page.evaluate(() => document.getElementById('rec-cursor').classList.remove('click'));
  };
  const typeInto = async (selector, text) => {
    await click(selector);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(text, { delay: 220 });
  };
  const scrollPane = (sel, y) => page.evaluate(([s, y]) => document.querySelector(s).scrollTo({ top: y, behavior: 'smooth' }), [sel, y]);
  const clearToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

  const journal = async (html, ms) => {
    await page.evaluate((h) => {
      const d = document.createElement('div'); d.id = 'rec-journal';
      d.style.cssText = 'position:fixed;inset:0;z-index:9998;display:grid;place-items:center;background:rgba(18,20,18,.93);font-family:Segoe UI,sans-serif;transition:opacity .6s';
      d.innerHTML = h; document.body.append(d);
    }, html);
    await wait(ms);
    await page.evaluate(() => { const d = document.getElementById('rec-journal'); d.style.opacity = 0; setTimeout(() => d.remove(), 700); });
    await wait(700);
  };

  await card('Вывоз вторсырья · диспетчерская', 'IT Fest 2026 · Co-Pilot · GreenTech — финальная версия, сценарий защиты', 3200);

  // 1. Смена и три ответа
  await cap('Координатор открывает смену: М1 — 30 кг / 20 мин, М2 — 45 кг / 35 мин', 'Сразу видно: кто что забирает, какая срочная остаётся и что изменить');
  await point('.answers .ans:nth-child(1)');
  await wait(2200);
  await point('.answers .ans:nth-child(2)');
  await wait(1600);
  await cap('Совместный план: М1 — A, М2 — B + C. Три срочные точки, 75 кг', 'Сверено независимым полным перебором прямо в браузере');
  await point('.kpis .kpi:nth-child(1)');
  await wait(1800);
  await cap('Каждый итог раскрывается по строкам таблицы', 'Масса: 30 + 20 + 25 = 75 кг — строки A, B, C');
  await click('.kpi[data-key="mass"]');
  await wait(2600);
  await click('.kpi[data-key="mass"]');
  await wait(600);

  // 2. A выполнена
  await cap('Машина 1 забрала A — «Выполнен»', 'Машина, точка, груз и время зафиксированы; заезд уходит в историю');
  await click('button[data-action=complete][data-point=A]');
  await wait(1200);
  await clearToasts();
  await point('.truck-card[data-truck="M1"] .history-note');
  await wait(2200);

  // 3. Лимит М2 и сравнение до применения
  await cap('Машина 2 задерживается: лимит времени 35 → 25 минут', 'Сначала сравниваем с текущим планом — ничего не применено');
  await typeInto("input[data-path='trucks.1.timeLimit']", '25');
  await wait(900);
  await click('button[data-action=whatif]');
  await wait(1200);
  await cap('Два плана рядом: B выпадет, D добавится, A сохраняется', 'Срочные −1, масса −10 кг, время −10 мин — всё из текущих данных');
  await point('.wi-col.is-next');
  await wait(2600);
  await point('.wi-facts');
  await wait(2400);
  await click('button[data-action=whatif-apply]');
  await wait(900);
  await clearToasts();

  // 4. Результат и объяснение
  await cap('М2 берёт C + D — 35 кг за 25 минут. За смену: 2 срочные точки и 65 кг', 'Подсвечены только изменившиеся строки; A осталась в истории');
  await point('.truck-card[data-truck="M2"] .gauges');
  await wait(2600);
  await point('.kpis .kpi:nth-child(2)');
  await wait(1800);
  await cap('Почему B отложена и что изменить, чтобы её забрать', 'М1 не хватает 20 кг и 15 мин, М2 — 10 кг и 20 мин; «Проверить» покажет вариант');
  await point('.answers .ans:nth-child(3)');
  await wait(1800);
  await scrollPane('#pane-plan', 99999);
  await wait(1200);
  await point('.reason[data-point="B"]');
  await wait(3000);
  await cap('Журнал смены: исходные условия рядом с каждым результатом', 'Лимит М2 35 → 25 мин, A выполнена · М1; −B +D');
  await point('#pane-log .event:nth-child(1)');
  await wait(2600);
  await scrollPane('#pane-plan', 0);

  // 5. Контрпример
  await cap('Контрпример K–P: когда раздельное планирование теряет срочную точку', 'Все точки 90 %. М1 — 25 кг / 10 мин, М2 — 40 кг / 25 мин');
  await point('#preset');
  await page.selectOption('#preset', 'counterexample-kp');
  await wait(1200);
  await clearToasts();
  await click('.nav button[data-view=compare]');
  await wait(1200);
  await cap('Раздельно (B): М2 забирает K + L, первой ничего не подходит — 2 срочные, 40 кг', 'Совместно (C): М1 — K, М2 — L + M — 3 срочные, 52 кг, 21 мин');
  await point('.data-table tbody tr:nth-child(2)');
  await wait(2400);
  await point('.data-table tbody tr:nth-child(3)');
  await wait(2000);
  await cap('Причина: K подходит обеим машинам, а заезд M (11 мин) — только второй', 'Независимый перебор: 243 назначения, 4 оптимальных — все 3 срочные, 52 кг');
  await point('.gap-card');
  await wait(3600);
  await cap('Эксперимент: 4 смены × 3 прогона против полного перебора', 'C — 12 из 12 оптимальных, B — 6, A — 5; нарушений лимитов и повторов 0');
  await page.evaluate(() => document.querySelector('.page').scrollTo({ top: 760, behavior: 'smooth' }));
  await wait(3200);
  await hideCap();

  // 6. Журнал ИИ: запись и её проверка
  await journal(`<div style="width:1500px;color:#f2f1ec">
      <div style="width:110px;height:10px;background:#ff4d12;margin-bottom:28px"></div>
      <div style="font:700 22px/1 Segoe UI;letter-spacing:.14em;text-transform:uppercase;color:#9a9d94">Журнал ИИ · запись 6 · проверка ответа</div>
      <h1 style="font:600 60px/1.05 'Bahnschrift SemiCondensed',Bahnschrift,sans-serif;margin:16px 0 26px">ИИ сделал отметку заезда — мы проверили двойной клик</h1>
      <table style="width:100%;border-collapse:collapse;font-size:27px;line-height:1.35">
        <tr><td style="color:#9a9d94;padding:10px 24px 10px 0;width:300px;vertical-align:top">Результат ИИ</td><td style="padding:10px 0">Кнопка «Выполнен» фиксирует машину, точку, груз и время; план пересчитывается по остатку</td></tr>
        <tr><td style="color:#9a9d94;padding:10px 24px 10px 0;vertical-align:top">Что нашли</td><td style="padding:10px 0">После отметки список перестраивается: второй клик попадает в «Отменить» или следующий заезд</td></tr>
        <tr><td style="color:#9a9d94;padding:10px 24px 10px 0;vertical-align:top">Вход</td><td style="padding:10px 0">Телефон 375×812, вид «Водитель», двойное нажатие «Заезд B выполнен»</td></tr>
        <tr><td style="color:#9a9d94;padding:10px 24px 10px 0;vertical-align:top">Ожидаемо</td><td style="padding:10px 0">Отмечена только B, груз учтён один раз</td></tr>
        <tr><td style="color:#9a9d94;padding:10px 24px 10px 0;vertical-align:top">Фактически</td><td style="padding:10px 0;color:#7fd6a8;font-weight:600">В истории одна запись — B, 20 кг, 20 мин; C осталась в плане; итог 75 кг не изменился</td></tr>
      </table>
      <p style="font-size:22px;color:#9a9d94;margin-top:26px">docs/ai-journal.md · каждая находка — с входом, ожидаемым и фактическим результатом</p>
    </div>`, 9000);

  // 7. Изменение жюри
  await click('.nav button[data-view=console]');
  await page.selectOption('#preset', 'control-one-truck');
  await wait(900);
  await clearToasts();
  await cap('Изменение жюри по живым данным: одна машина 50 кг / 30 мин, заполнение D 84 → 85 %', 'Ровно 85 % — точка уже срочная');
  await typeInto("input[data-path='trucks.0.timeLimit']", '30');
  await page.keyboard.press('Enter');
  await wait(900);
  await typeInto("input[data-path='points.3.fill']", '84');
  await page.keyboard.press('Enter');
  await wait(1400);
  await typeInto("input[data-path='points.3.fill']", '85');
  await page.keyboard.press('Enter');
  await wait(900);
  await clearToasts();
  await point('.kpis .kpi:nth-child(1)');
  await wait(2600);
  await hideCap();

  await card('github.com/gennadiy0041/greentech-recycling-dispatch', 'npm start · npm test · npm run experiment — без зависимостей и сети', 3400);

  await cdp.send('Page.stopScreencast');
  await wait(300);
  // список для ffmpeg concat: длительность каждого кадра — до следующего
  const lines = [];
  for (let i = 0; i < frames.length; i++) {
    const d = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - frames[i].t) : 0.5;
    lines.push(`file 'frames/${frames[i].name}'`, `duration ${d.toFixed(4)}`);
  }
  lines.push(`file 'frames/${frames[frames.length - 1].name}'`);
  fs.writeFileSync(path.join(outDir, 'list.txt'), lines.join(String.fromCharCode(10)));
  console.log('frames:', frames.length, 'seconds:', (frames.at(-1).t - frames[0].t).toFixed(1));
  await context.close();
  await browser.close();
})();
