// Запись резервного видео (до 3 минут) со сценарием защиты — субтитры, курсор, 1920×1080.
// Необязательный инструмент для материалов сдачи; приложению он не нужен.
//
//   npm start                                   (в соседнем терминале)
//   npm i --no-save playwright-core             (один раз; браузер — установленный Microsoft Edge)
//   node scripts/record-demo.cjs http://localhost:5173/ materials
//   ffmpeg -f concat -safe 0 -i materials/list.txt -vf "fps=30,format=yuv420p" -c:v libx264 -crf 20 -movflags +faststart materials/greentech-defense-demo.mp4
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

  await card('Вывоз вторсырья · диспетчерская', 'IT Fest 2026 · Co-Pilot · GreenTech — сценарий защиты', 3200);

  await cap('Контрольная смена стр. 13: М1 — 30 кг / 20 мин, М2 — 45 кг / 35 мин', 'Точки A–D: заполнение, партия и время заезда; срочная — от 85 %');
  await point('.truck-row:nth-of-type(2) .field:nth-of-type(2)');
  await wait(1800);
  await point('.points-table tbody tr:nth-child(1)');
  await wait(1600);

  await cap('Совместный план: М1 — A, М2 — B + C. Три срочные точки, 75 кг', 'Сверено независимым полным перебором прямо в браузере');
  await point('.kpis .kpi:nth-child(1)');
  await wait(1700);
  await point('.seg-bar[data-point="B"]');
  await wait(1600);
  await point('.seg-bar[data-point="C"]');
  await wait(1400);

  await cap('Поломка после старта: М1 уже забрала A — отмечаем заезд выполненным', 'Фактические масса и время заезда фиксируются');
  await click('button[data-action=complete][data-point=A]');
  await wait(900);
  await clearToasts();
  await wait(1200);

  await cap('Судья снижает лимит М2 с 35 до 25 минут', 'Поле подсвечено, кнопка пересчёта ждёт подтверждения');
  await typeInto("input[data-path='trucks.1.timeLimit']", '25');
  await wait(1400);
  await point('button[data-action=recalc]');
  await wait(900);
  await page.keyboard.press('Enter');
  await wait(700);
  await clearToasts();
  await cap('Пересчёт по остатку: М2 берёт C + D — 35 кг за 25 минут', 'Итог парка: 2 срочные точки и 65 кг. A остаётся в истории');
  await point('.truck-card[data-truck="M2"] .gauges');
  await wait(2600);
  await point('.kpis .kpi:nth-child(2)');
  await wait(1800);

  await cap('Почему именно C + D', '5 допустимых вариантов → 3 с одной новой срочной → 1 с максимумом массы (35 кг)');
  await scrollPane('#pane-plan', 600);
  await wait(1200);
  await point('.funnel');
  await wait(2600);
  await point('.alts tbody tr:nth-child(2)');
  await wait(1800);
  await cap('B не помещается ни в одну машину', 'М1: свободно 0 кг и 5 мин · М2: свободно 10 кг и 0 мин');
  await scrollPane('#pane-plan', 1050);
  await wait(1000);
  await point('.reason[data-point="B"]');
  await wait(2800);

  await cap('Журнал смены: исходные условия рядом с каждым результатом', 'Лимит М2 35 → 25 мин, A выполнена · М1, план М2: −B +D');
  await point('#pane-log .event:nth-child(1)');
  await wait(3200);

  await cap('Ошибка ввода не ломает план', 'Заполнение 150 % — поле подсвечено, указано что исправить, на экране последний корректный план');
  await scrollPane('#pane-plan', 0);
  await typeInto("input[data-path='points.1.fill']", '150');
  await page.keyboard.press('Enter');
  await wait(900);
  await point('.error-list');
  await wait(2600);
  await clearToasts();
  await typeInto("input[data-path='points.1.fill']", '95');
  await page.keyboard.press('Enter');
  await wait(1000);
  await clearToasts();

  await cap('Одна машина 50 кг / 35 мин: A + B — две срочные, 50 кг, 35 мин', 'C нельзя добавить ни по массе, ни по времени');
  await point('#preset');
  await page.selectOption('#preset', 'control-one-truck');
  await wait(2600);
  await clearToasts();
  await cap('Лимит времени 30 минут: A + D — одна срочная, 40 кг, 25 мин', 'Две срочные невозможны: A + C = 55 кг при лимите 50');
  await typeInto("input[data-path='trucks.0.timeLimit']", '30');
  await page.keyboard.press('Enter');
  await wait(1200);
  await scrollPane('#pane-plan', 1150);
  await wait(2800);
  await scrollPane('#pane-plan', 0);
  await cap('Лимит 9 минут: нет доступных заездов', 'План пуст, итоги равны нулю, причина показана');
  await typeInto("input[data-path='trucks.0.timeLimit']", '9');
  await page.keyboard.press('Enter');
  await wait(2800);
  await clearToasts();

  await cap('Контрольные прогоны задания: ожидаемое рядом с фактом', 'Все 9 совпадают; любой прогон открывается в диспетчерской');
  await click('.nav button[data-view=checks]');
  await wait(3200);

  await cap('Эксперимент: 4 смены × 3 прогона против полного перебора', 'Совместный план C — 12 из 12, раздельный B — 6, по порядку ID A — 5; нарушений лимитов 0');
  await click('.nav button[data-view=compare]');
  await wait(2200);
  await page.evaluate(() => document.querySelector('.page').scrollTo({ top: 520, behavior: 'smooth' }));
  await wait(3600);
  await hideCap();

  await card('github.com/gennadiy0041/greentech-recycling-dispatch', 'Демо: gennadiy0041.github.io/greentech-recycling-dispatch · npm start · npm test · npm run experiment', 3600);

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
