// Проверка тура «Пройти демо» (Driver.js) в настоящем браузере — одна функция для `playwright-cli run-code`.
// Запуск: npm run demo:tour-check (demo/playwright/tour-check.mjs подставляет параметры между OPTIONS и END).
// Проверяет: запуск, прохождение до конца с действием пользователя, выход посередине, повторный запуск.
async (page) => {
  const OPTIONS = /*OPTIONS*/ { "url": "http://localhost:5173/", "shots": "", "width": 1920, "height": 1080 } /*END*/;
  const shot = async (name) => {
    if (!OPTIONS.shots) return;
    await page.waitForTimeout(500); // окно тура появляется с анимацией
    await page.screenshot({ path: `${OPTIONS.shots}/${name}.png` });
  };
  const text = async (loc) => ((await loc.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const expect = (cond, message) => {
    if (!cond) throw new Error(`Проверка тура не прошла: ${message}`);
  };

  await page.setViewportSize({ width: OPTIONS.width, height: OPTIONS.height });
  await page.goto(OPTIONS.url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const startBtn = page.getByRole('button', { name: 'Пройти демо' });
  const popover = page.locator('.driver-popover');
  const title = popover.locator('.driver-popover-title');
  const desc = popover.locator('.driver-popover-description');
  const progress = popover.locator('.driver-popover-progress-text');
  const next = popover.getByRole('button', { name: 'Дальше' });
  const timeM2 = page.getByRole('textbox', { name: 'Лимит времени М2, мин' });
  const heading = page.getByRole('heading', { level: 2 });
  const log = [];

  // Перед туром «портим» смену: тур всё равно должен начаться с контрольной смены (М2 — 35 мин).
  await timeM2.fill('30');
  await timeM2.press('Enter');
  await heading.filter({ hasText: /М2:/ }).waitFor();

  /* ---------- A. Запуск и прохождение до конца ---------- */
  await startBtn.click();
  await title.filter({ hasText: 'Текущий план смены' }).waitFor();
  expect((await timeM2.inputValue()) === '35', 'тур не вернул контрольную смену');
  log.push({ pass: 'A', step: 1, title: await text(title), progress: await text(progress), description: await text(desc) });
  await shot('tour-A1-plan');

  await next.click();
  await title.filter({ hasText: 'Ваш ход' }).waitFor();
  const nextShown = await next.isVisible().catch(() => false);
  await page
    .waitForFunction(() => document.activeElement?.getAttribute('data-path') === 'trucks.1.timeLimit', null, { timeout: 3000 })
    .catch(() => {});
  const focused = await page.evaluate(() => {
    const a = document.activeElement;
    return a?.getAttribute('data-path') ?? `${a?.tagName}.${a?.className}`;
  });
  expect(!nextShown, 'на шаге действия не должно быть кнопки «Дальше»');
  expect(focused === 'trucks.1.timeLimit', `фокус не в поле времени М2 (${focused})`);
  log.push({ pass: 'A', step: 2, title: await text(title), progress: await text(progress), nextShown, focused });
  await shot('tour-A2-your-move');

  await timeM2.pressSequentially('25', { delay: 80 });
  await timeM2.press('Enter');
  await title.filter({ hasText: 'План пересчитан' }).waitFor();
  const resultDesc = await text(desc);
  expect(/C \+ D/.test(resultDesc) && /35 \/ 45 кг/.test(resultDesc) && /25 \/ 25 мин/.test(resultDesc), `текст шага 3: ${resultDesc}`);
  log.push({ pass: 'A', step: 3, title: await text(title), progress: await text(progress), description: resultDesc, plan: await text(heading) });
  await shot('tour-A3-result');

  await next.click();
  await title.filter({ hasText: 'Почему точка отложена' }).waitFor();
  const deferredDesc = await text(desc);
  expect(/Точке B/.test(deferredDesc), `текст шага 4: ${deferredDesc}`);
  log.push({ pass: 'A', step: 4, title: await text(title), progress: await text(progress), description: deferredDesc });
  await shot('tour-A4-deferred');

  await popover.getByRole('button', { name: 'Готово' }).click();
  await popover.waitFor({ state: 'detached' });
  const overlayAfterDone = await page.locator('.driver-overlay').count();
  expect(overlayAfterDone === 0, 'после «Готово» осталось затемнение');
  log.push({ pass: 'A', finished: true, overlay: overlayAfterDone, plan: await text(heading) });

  /* ---------- B. Повторный запуск и выход посередине (Esc на шаге действия) ---------- */
  await startBtn.click();
  await title.filter({ hasText: 'Текущий план смены' }).waitFor();
  const restartLimit = await timeM2.inputValue();
  expect(restartLimit === '35', `повторный запуск начался не с 35 мин (${restartLimit})`);
  await next.click();
  await title.filter({ hasText: 'Ваш ход' }).waitFor();
  await shot('tour-B2-before-escape');
  await page.keyboard.press('Escape');
  await popover.waitFor({ state: 'detached' });
  const overlayAfterEsc = await page.locator('.driver-overlay').count();
  expect(overlayAfterEsc === 0, 'после выхода посередине осталось затемнение');
  // Приложение работает как обычно: пересчёт без тура
  await timeM2.fill('25');
  await timeM2.press('Enter');
  await heading.filter({ hasText: /М2:\s*C \+ D/ }).waitFor();
  const popoversAfter = await popover.count();
  expect(popoversAfter === 0, 'после выхода тур сам открылся снова');
  log.push({ pass: 'B', restartLimit, exitedAt: 2, overlay: overlayAfterEsc, appStillWorks: await text(heading) });
  await shot('tour-B-after-exit');

  /* ---------- C. Третий запуск и выход крестиком на первом шаге ---------- */
  await startBtn.click();
  await title.filter({ hasText: 'Текущий план смены' }).waitFor();
  await popover.getByRole('button', { name: 'Выйти из тура' }).click();
  await popover.waitFor({ state: 'detached' });
  log.push({ pass: 'C', closedBy: 'крестик', overlay: await page.locator('.driver-overlay').count(), plan: await text(heading) });

  return { ok: true, viewport: page.viewportSize(), log };
}
