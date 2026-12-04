// Экран «Контрольные прогоны»: каждая строка таблицы проверок из задания,
// ожидаемый результат дословно и фактический — вычисленный тем же кодом, что и план.

import { esc, icon } from '../lib/dom.js';

export function renderChecks(state) {
  const runs = state.checks ?? [];
  const results = runs.map((r) => {
    const started = performance.now();
    let res;
    try {
      res = r.run();
    } catch (err) {
      res = { pass: false, actual: `Ошибка: ${err.message}` };
    }
    return { ...r, ...res, ms: performance.now() - started };
  });
  const passed = results.filter((r) => r.pass).length;
  return `
    <div class="page-inner">
      <div class="page-head">
        <div>
          <p class="eyebrow">Проверка прототипа · стр. 12–13 задания</p>
          <h1>Контрольные прогоны</h1>
          <p>Слева — ожидаемый результат из документа, справа — факт, вычисленный при открытии этой страницы.
            Любой прогон можно открыть в диспетчерской и повторить вручную.</p>
        </div>
        <div class="check-summary">${icon(passed === results.length ? 'check' : 'alert', `width="22" height="22" style="color:var(--${passed === results.length ? 'ok' : 'danger'})"`)}
          ${passed} из ${results.length} совпадают</div>
      </div>
      <div class="checks">
        ${results
          .map(
            (r) => `
          <div class="check${r.pass ? '' : ' is-fail'}">
            <div class="check-mark">${icon(r.pass ? 'check' : 'x')}</div>
            <div>
              <div class="src">${esc(r.source)}</div>
              <h3>${esc(r.title)}</h3>
              <p><span class="muted">Ожидается:</span> ${esc(r.expected)}</p>
            </div>
            <div class="actual"><span class="muted">Факт:</span> ${esc(r.actual)}<div class="muted small" style="margin-top:4px">${r.ms.toFixed(1)} мс</div></div>
            <button class="light-btn" data-action="open-check" data-check="${esc(r.key)}">${icon('play')} Открыть</button>
          </div>`,
          )
          .join('')}
      </div>
    </div>`;
}
