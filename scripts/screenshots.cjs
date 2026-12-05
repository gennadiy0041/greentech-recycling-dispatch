// Скриншоты финальной версии для README, описания и презентации — через обычный интерфейс
// (клики и ввод с клавиатуры), в установленном Microsoft Edge. Приложению скрипт не нужен.
//   npm start  ·  npm i --no-save playwright-core (или NODE_PATH к уже установленному playwright-core)
//   node scripts/screenshots.cjs http://localhost:5173/dispatch.html docs/screenshots
const { chromium } = require('playwright-core');
const path = require('path');

(async () => {
  const [url = 'http://localhost:5173/dispatch.html', outDir = 'docs/screenshots'] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const shot = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(outDir, name) });
    console.log('ok', name);
  };
  const preset = async (key) => {
    await page.selectOption('#preset', key);
    await page.waitForTimeout(300);
  };
  const setField = async (p, value, enter = true) => {
    const f = page.locator(`input[data-path="${p}"]`);
    await f.click();
    await f.fill(String(value));
    if (enter) await f.press('Enter');
  };

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  // 01 — контрольная смена двух машин: три ответа, итоги, обе машины рядом
  await shot('01-plan-two-trucks.png');

  // 04 — итог «Масса» раскрыт по строкам
  await page.click('.kpi[data-key="mass"]');
  await shot('04-total-breakdown-mass.png');
  await page.click('.kpi[data-key="mass"]');

  // 02 — A выполнена, лимит М2 изменён, окно «Сравнить с текущим планом»
  await page.click('[data-action="complete"][data-point="A"]');
  await page.waitForTimeout(900);
  await setField('trucks.1.timeLimit', 25, false);
  await page.click('[data-action="whatif"]');
  await shot('02-compare-with-current-plan.png');

  // 03 — вариант применён: М2 C + D, 65 кг, подсветка изменений
  await page.click('[data-action="whatif-apply"]');
  await page.waitForTimeout(300);
  await shot('03-breakdown-c-plus-d-65kg.png');

  // 05 — почему B отложена и что изменить
  await page.locator('[data-tour="deferred"]').scrollIntoViewIfNeeded();
  await shot('05-deferred-deficit-and-fix.png');

  // 06 — контрпример K–P на вкладке «Сравнение A · B · C»
  await page.click('.nav button[data-view="console"]');
  await preset('counterexample-kp');
  await page.click('.nav button[data-view="compare"]');
  await shot('06-compare-abc-counterexample.png');

  // 07 — ошибки ввода: последний корректный план и подпись данных расчёта
  await page.click('.nav button[data-view="console"]');
  await preset('control-two-trucks');
  await setField('points.3.id', 'c', false);
  await setField('points.1.fill', 150, false);
  await setField('points.0.mass', 0, true);
  await shot('07-input-errors-last-valid-plan.png');
  await page.click('[data-action="reset"]');

  // 08 — контрольные прогоны
  await page.click('.nav button[data-view="checks"]');
  await shot('08-control-runs.png');

  // 09 — вид «Водитель» на телефоне
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + '#driver/M2', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await shot('09-driver-phone.png');

  await browser.close();
})();
