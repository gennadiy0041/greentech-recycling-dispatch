// Запись клипа режима «Зал» для резервного видео: экран диспетчерской и телефон зрителя одновременно.
// Телефон нажимает настоящую кнопку на своей странице, остальные «зрители» шлют сигналы через ntfy.sh.
// Необязательный инструмент для материалов сдачи; приложению он не нужен.
//
//   npm start                                     (в соседнем терминале; порт — первый аргумент)
//   NODE_PATH=<global>/@playwright/cli/node_modules node scripts/record-zal.cjs http://localhost:5173 materials/zal
//   → materials/zal/projector.webm, phone.webm, timeline.json
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const [base, outDir] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge' });
  const proj = await browser.newContext({ viewport: { width: 1366, height: 768 }, recordVideo: { dir: outDir, size: { width: 1366, height: 768 } } });
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    recordVideo: { dir: outDir, size: { width: 390, height: 844 } },
  });
  const t0 = Date.now();
  const marks = {};
  const mark = (k) => (marks[k] = (Date.now() - t0) / 1000);

  mark('projStart');
  const p = await proj.newPage();
  await p.goto(`${base}/obhod/?zal#/shift`);
  await p.waitForFunction(() => window.__zal?.state.linked, null, { timeout: 20000 });
  const topic = await p.evaluate(() => window.__zal.state.topic);
  // ИИ-панель в клипе не нужна: карта и панель «Зал» на весь экран.
  await p.evaluate(() => document.querySelector('[data-ai="close"]')?.click());
  await sleep(600);

  mark('phoneStart');
  const m = await phone.newPage();
  await m.goto(`${base}/zal/?t=${topic}&p=B`);
  await m.waitForFunction(() => document.getElementById('link').classList.contains('on'), null, { timeout: 20000 });
  await sleep(1500);
  mark('ready');

  // Зритель на площадке B нажимает «100 %».
  await sleep(2500);
  mark('tap');
  await m.tap('button[data-fill="100"]');
  await p.waitForFunction(() => window.__zal.state.signals >= 1, null, { timeout: 20000 });
  mark('first');
  await sleep(4500);

  // Остальной зал: ещё четыре площадки становятся срочными.
  const send = (body) => fetch(`https://ntfy.sh/${topic}`, { method: 'POST', body: JSON.stringify({ v: 1, ...body }) });
  mark('crowd');
  for (const [pt, f, c] of [['H', 90, 'r2'], ['F', 100, 'r3'], ['E', 95, 'r4'], ['A', 92, 'r5']]) {
    await send({ p: pt, f, c });
    await sleep(1700);
  }
  await p.waitForFunction(() => window.__zal.state.signals >= 5, null, { timeout: 20000 });
  mark('crowdDone');
  await sleep(6000);
  mark('end');

  fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify({ topic, marks }, null, 2));
  const pv = p.video();
  const mv = m.video();
  await proj.close();
  await phone.close();
  fs.renameSync(await pv.path(), path.join(outDir, 'projector.webm'));
  fs.renameSync(await mv.path(), path.join(outDir, 'phone.webm'));
  await browser.close();
  console.log(JSON.stringify(marks));
})();
