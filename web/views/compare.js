// Экран «Сравнение A · B · C»: три режима на текущей смене против независимого
// полного перебора и итоги эксперимента 4 смены × 3 прогона (experiments/results).

import { planShift, ALGORITHMS, explainModeGap } from '../../src/core/index.js';
import { bruteForce, verifyPlan } from '../../experiments/bruteforce.js';
import { esc, icon, num, truckLabel, truckVar, urgentWord } from '../lib/dom.js';

const REF_LIMIT = 600000;

export function renderCompare(state) {
  return `
    <div class="page-inner">
      <div class="page-head">
        <div>
          <p class="eyebrow">Сравнительный эксперимент · стр. 14 задания</p>
          <h1>Когда раздельное планирование теряет срочную точку</h1>
          <p>A — точки по порядку ID, каждая первой машине, где хватает обоих лимитов. B — сначала лучший рейс М2,
            затем М1 по остатку. C — совместная оптимизация. Эталон — независимый полный перебор назначений
            «пропустить / М1 / М2».</p>
        </div>
      </div>
      ${currentShift(state)}
      ${experiment(state)}
    </div>`;
}

function currentShift(state) {
  const shift = state.committed;
  if (!shift) return '';
  const k = shift.trucks.length;
  const free = shift.points.length - shift.completed.length;
  const ref = (k + 1) ** free <= REF_LIMIT ? bruteForce(shift) : null;
  const rows = ['A', 'B', 'C'].map((key) => {
    const started = performance.now();
    const plan = planShift(shift, { algorithm: key });
    const ms = performance.now() - started;
    const check = verifyPlan(shift, plan.raw.lists);
    const optimal = ref && plan.totals.urgent === ref.urgent && plan.totals.mass === ref.mass && plan.totals.time === ref.time;
    return { key, plan, ms, check, optimal };
  });
  const listCell = (plan, i) => {
    const t = plan.trucks[i];
    const done = t.completed.map((c) => c.id);
    const planned = t.planned.map((p) => p.id);
    const txt = [...done.map((d) => d + '✓'), ...planned].join('+');
    return txt ? `<span class="chip" style="--truck:${truckVar(i)}">${esc(txt)}</span>` : '<span class="chip empty">—</span>';
  };
  return `
    <div class="section-title" style="margin-top:8px"><h2>Текущая смена: ${esc(shift.name)}</h2>
      <span class="eyebrow">${shift.trucks.map((t, i) => `${truckLabel(i)} ${num(t.massLimit)} кг / ${num(t.timeLimit)} мин`).join(' · ')}</span></div>
    <table class="data-table" style="margin-bottom:28px">
      <thead><tr>
        <th>Режим</th>${shift.trucks.map((_, i) => `<th>${truckLabel(i)}</th>`).join('')}
        <th class="r">Срочные</th><th class="r">Масса</th><th class="r">Время</th>
        <th>Против эталона</th><th>Лимиты и повторы</th><th class="r">Расчёт</th>
      </tr></thead>
      <tbody>
        ${rows
          .map(
            (r) => `<tr>
          <td><span class="mode-key">${r.key}</span>${esc(ALGORITHMS[r.key].title)}</td>
          ${shift.trucks.map((_, i) => `<td>${listCell(r.plan, i)}</td>`).join('')}
          <td class="r big">${r.plan.totals.urgent}</td>
          <td class="r big">${num(r.plan.totals.mass)} кг</td>
          <td class="r big">${num(r.plan.totals.time)} мин</td>
          <td>${
            ref
              ? r.optimal
                ? `<span class="verdict-cell ok">${icon('check')} оптимально</span>`
                : `<span class="verdict-cell bad">${icon('x')} ${gap(r.plan.totals, ref)}</span>`
              : '<span class="muted small">перебор не выполнялся</span>'
          }</td>
          <td>${
            r.check.violations.length || r.check.duplicates
              ? `<span class="verdict-cell bad">${icon('alert')} ${r.check.violations.length} нарушений, ${r.check.duplicates} повторов</span>`
              : `<span class="verdict-cell ok">${icon('check')} 0 нарушений</span>`
          }</td>
          <td class="r mono small">${r.ms.toFixed(2)} мс</td>
        </tr>`,
          )
          .join('')}
        ${
          ref
            ? `<tr>
          <td><span class="mode-key ref">=</span>Эталон · полный перебор</td>
          ${ref.lists.map((ids, i) => `<td>${ids.length ? `<span class="chip" style="--truck:${truckVar(i)}">${ids.join('+')}</span>` : '<span class="chip empty">—</span>'}</td>`).join('')}
          <td class="r big">${ref.urgent}</td><td class="r big">${num(ref.mass)} кг</td><td class="r big">${num(ref.time)} мин</td>
          <td colspan="3" class="muted small">${ref.enumerated.toLocaleString('ru-RU')} назначений, ${ref.feasibleCount} допустимых, ${ref.optimalCount} оптимальных. Выполненные заезды учтены.</td>
        </tr>`
            : ''
        }
      </tbody>
    </table>
    ${gapBlock(shift, rows)}`;
}

/** Почему раздельный режим B проиграл совместному C — из данных текущей смены. */
function gapBlock(shift, rows) {
  if (shift.trucks.length < 2) return '';
  const b = rows.find((r) => r.key === 'B').plan;
  const c = rows.find((r) => r.key === 'C').plan;
  const g = explainModeGap(shift, b, c);
  if (!g) {
    return `<div class="card gap-card ok" style="margin:-14px 0 28px"><b>B и C дают одинаковый итог на этой смене.</b>
      <span class="muted">Раздельное планирование проигрывает только там, где первая по очереди машина забирает точку, нужную другой.</span></div>`;
  }
  return `<div class="card gap-card" style="margin:-14px 0 28px">
    <div class="section-title"><h3>Почему раздельный режим B проиграл</h3><span class="eyebrow">из данных этой смены</span></div>
    <ol class="gap-lines">${g.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
  </div>`;
}

function gap(t, ref) {
  const parts = [];
  if (t.urgent !== ref.urgent) parts.push(`${t.urgent - ref.urgent > 0 ? '+' : '−'}${Math.abs(t.urgent - ref.urgent)} ${urgentWord(Math.abs(t.urgent - ref.urgent))}`);
  if (t.mass !== ref.mass) parts.push(`${t.mass - ref.mass > 0 ? '+' : '−'}${num(Math.abs(t.mass - ref.mass))} кг`);
  if (t.time !== ref.time) parts.push(`${t.time - ref.time > 0 ? '+' : '−'}${num(Math.abs(t.time - ref.time))} мин`);
  return parts.join(', ');
}

function experiment(state) {
  const exp = state.compare;
  if (!exp) {
    return `<div class="card"><p class="muted" style="margin:0">Итоги эксперимента ещё не сформированы: выполните <code>npm run experiment</code>.</p></div>`;
  }
  const s = exp.summary;
  const modeCard = (key) => {
    const m = s.modes[key];
    return `<div class="kpi">
      <div class="kpi-label"><span class="mode-key" style="width:20px;height:20px;font-size:12px">${key}</span>${esc(ALGORITHMS[key].title)}</div>
      <div class="kpi-value">${m.optimal}<small>из ${s.runs} оптимальны</small></div>
      <div class="kpi-foot">нарушений лимитов ${m.violations} · повторов ${m.duplicates} · потеряно срочных ${m.lostUrgent}, кг ${num(m.lostMass)}</div>
    </div>`;
  };
  return `
    <div class="section-title"><h2>Эксперимент: 4 смены × 3 прогона</h2>
      <span class="eyebrow">сформирован ${new Date(exp.generatedAt).toLocaleString('ru-RU')} · <code>npm run experiment</code></span></div>
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">${['A', 'B', 'C'].map(modeCard).join('')}</div>
    <table class="data-table">
      <thead><tr><th>Сценарий</th><th>Эталон</th><th>A</th><th>B</th><th>C</th><th></th></tr></thead>
      <tbody>
        ${exp.scenarios
          .map((sc) => {
            const cell = (key) => {
              const r = sc.modes[key];
              return `<td>${r.optimal ? `<span class="verdict-cell ok">${icon('check')}</span>` : `<span class="verdict-cell bad">${icon('x')}</span>`}
                <span class="small">${r.urgent} · ${num(r.mass)} кг · ${num(r.time)} мин</span>
                <div class="muted small mono">${r.lists.map((l, i) => `${truckLabel(i)}:${l.join('+') || '—'}`).join(' ')}</div></td>`;
            };
            return `<tr>
              <td><b>${esc(sc.id)}</b><div class="muted small">${esc(sc.title)}</div></td>
              <td><span class="small">${sc.reference.urgent} · ${num(sc.reference.mass)} кг · ${num(sc.reference.time)} мин</span>
                <div class="muted small">${sc.reference.optimalCount} оптим. из ${sc.reference.feasibleCount}</div></td>
              ${cell('A')}${cell('B')}${cell('C')}
              <td><button class="light-btn" data-action="open-shift" data-shift="${esc(sc.shift)}" data-run="${esc(sc.run)}">${icon('play')} Открыть</button></td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;
}
