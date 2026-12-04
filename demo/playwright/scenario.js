// Сценарий демо-ролика «Машина 2 задерживается»: лимит времени М2 35 → 25 мин, Enter, новый план.
// Это одна функция для `playwright-cli run-code --filename`; запускайте её через `npm run demo:record`
// (скрипт demo/playwright/record.mjs подставляет параметры между метками OPTIONS и END).
// Локаторы — по ролям и подписям интерфейса (aria-label полей, заголовки), а не по координатам.
async (page) => {
  const OPTIONS = /*OPTIONS*/ { "url": "http://localhost:5173/", "record": false, "video": "", "pace": 1, "viewport": { "width": 1920, "height": 1080 } } /*END*/;

  let t0 = Date.now(); // с началом записи обнуляется: метки = секунды видео
  const marks = {};
  const mark = (name) => (marks[name] = Date.now() - t0);
  const pause = (ms) => page.waitForTimeout(Math.round(ms * OPTIONS.pace));

  // 1. Одинаковое начальное состояние: чистое хранилище → контрольная смена стр. 13 (М2 — 45 кг / 35 мин).
  if (OPTIONS.viewport) await page.setViewportSize(OPTIONS.viewport);
  await page.goto(OPTIONS.url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  // Узкое окно для внешней записи: масштаб страницы, чтобы раскладка осталась «широкой».
  if (OPTIONS.cssZoom) await page.evaluate((z) => (document.documentElement.style.zoom = String(z)), OPTIONS.cssZoom);
  const heading = page.getByRole('heading', { level: 2 });
  const timeM2 = page.getByRole('textbox', { name: 'Лимит времени М2, мин' });
  await heading.filter({ hasText: /М2:\s*B \+ C/ }).waitFor();
  const startValue = await timeM2.inputValue();
  if (startValue !== '35') throw new Error(`Начальное состояние не то: лимит времени М2 = ${startValue}, ожидалось 35`);

  const readPlan = () =>
    page.evaluate(() => {
      const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
      // «3» + <small>из 3</small> → «3 из 3»; дельту (+/− к прежнему плану) не берём
      const parts = (el) =>
        [...(el?.childNodes ?? [])]
          .filter((n) => !(n.classList && n.classList.contains('delta')))
          .map((n) => text(n))
          .filter(Boolean)
          .join(' ');
      const kpi = (label) => {
        const box = [...document.querySelectorAll('.kpi')].find((k) => text(k.querySelector('.kpi-label')) === label);
        return box ? parts(box.querySelector('.kpi-value')) : null;
      };
      const gauges = (id) =>
        [...document.querySelectorAll(`.truck-card[data-truck="${id}"] .gauge-value`)].map((g) => text(g.firstChild));
      return {
        plan: text(document.querySelector('.plan-head h2')),
        verdict: text(document.querySelector('.verdict')),
        urgent: kpi('Срочные точки'),
        mass: kpi('Масса'),
        time: kpi('Время заездов'),
        points: kpi('Точки'),
        m1: gauges('M1'),
        m2: gauges('M2'),
        deferred: [...document.querySelectorAll('.reason')].map((r) => text(r.querySelector('.rid'))),
      };
    });
  // Координаты ключевых элементов (для приближений в монтаже: demo/edit/build-edit.mjs).
  const box = async (locator) => {
    const b = await locator.boundingBox();
    return b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
  };
  const readBoxes = async () => ({
    field: await box(timeM2),
    fleet: await box(page.getByRole('heading', { name: 'Парк' })),
    heading: await box(heading),
    kpis: await box(page.locator('#pane-plan .kpis')),
    m2card: await box(page.locator('article[data-truck="M2"]')),
  });
  const before = await readPlan();
  const boxesBefore = await readBoxes();

  // 2. Запись: курсор Playwright рисуется в видео и плавно идёт к каждой цели.
  if (OPTIONS.record) {
    await page.screencast.start({ path: OPTIONS.video, size: { width: 1920, height: 1080 }, fps: 30 });
    t0 = Date.now();
    await page.screencast.showActions({
      cursor: 'pointer',
      duration: 700,
      style: {
        point: 'width: 22px; height: 22px; border-radius: 50%; background: rgba(255, 77, 18, .55); box-shadow: 0 0 0 3px rgba(255, 77, 18, .25)',
        title: 'display: none',
      },
    });
  } else {
    t0 = Date.now();
    // Внешняя запись (Recordly): тот же курсор Playwright рисуется прямо в окне страницы.
    if (OPTIONS.showCursor) await page.screencast.showActions({ cursor: 'pointer', duration: 700, style: { title: 'display: none' } });
  }
  mark('start');
  await pause(900);

  // Исходный план: М1 — A, М2 — B + C, три срочные точки.
  await heading.hover();
  mark('plan-before');
  await pause(1500);
  await page.getByText('Срочные точки', { exact: true }).hover();
  await pause(1300);

  // 3. Действие пользователя: М2 задерживается, лимит времени 35 → 25 минут.
  await timeM2.click();
  mark('field');
  await timeM2.press('Control+A');
  await timeM2.pressSequentially('25', { delay: 260 });
  mark('typed');
  await page.getByText('Есть непересчитанные изменения.').waitFor();
  await pause(1500);
  await timeM2.press('Enter');
  mark('enter');

  // 4. Результат: план пересчитан по новому лимиту, ждём новый заголовок плана.
  await heading.filter({ hasText: /М2:\s*C \+ D/ }).waitFor();
  mark('result');
  const after = await readPlan();
  const boxesAfter = await readBoxes();
  await pause(700);
  await page.locator('article[data-truck="M2"]').getByRole('heading', { name: 'Машина 2' }).hover();
  mark('m2-card');
  await pause(2300);
  await page.locator('#pane-plan').getByText('Масса', { exact: true }).first().hover();
  mark('kpi');
  await pause(1600);

  // 5. Почему отложена B: какой лимит мешает каждой машине.
  const deferredTitle = page.getByRole('heading', { name: 'Отложенные точки' });
  await deferredTitle.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await pause(900);
  const reasonB = page.locator('.reason[data-point="B"]');
  await reasonB.hover();
  mark('deferred');
  const deferredBox = await box(reasonB);
  const deferredReason = ((await reasonB.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const endValue = await timeM2.inputValue();
  await pause(2600);
  mark('end');

  if (OPTIONS.record || OPTIONS.showCursor) await page.screencast.hideActions();
  if (OPTIONS.record) await page.screencast.stop();

  return {
    ok: true,
    startValue,
    endValue,
    before,
    after,
    deferredReason,
    marks,
    boxes: { before: boxesBefore, after: boxesAfter, deferredB: deferredBox },
    viewport: page.viewportSize(),
    recorded: OPTIONS.record,
    video: OPTIONS.video,
  };
}
