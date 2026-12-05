// «Отчёты» — итоги смены и доказательства: из каких строк сложились числа, почему выбран план,
// сравнение режимов A · B · C на этой смене, эксперимент и контрольные прогоны задания.

import { planShift, ALGORITHMS } from '../../src/core/planner.js';
import { explainModeGap } from '../../src/core/explain.js';
import { bruteForce, verifyPlan } from '../../experiments/bruteforce.js';
import { clock, esc, icon, num, plural, siteWord, truckLabel, urgentWord } from '../lib/util.js';
import { moreUrgent, stopsLine, tchip, verifyBadge } from './parts.js';

export function renderReports(state) {
  const plan = state.plan;
  if (!plan) return '';
  const t = plan.totals;
  const served = t.points;
  return `
  <section class="page page-reports">
    <div class="rep-grid">
      <div class="col-left">
      <div class="card rep-main">
        <p class="eyebrow">Итоги смены · ${esc(state.committed.name)}</p>
        <h1 class="rep-big">${t.urgent} из ${t.urgentInShift}</h1>
        <p class="rep-sub">срочных площадок ${t.completedPoints ? 'вывезено и в плане' : 'в плане'}</p>
        <div class="rep-bar"><i data-w="${t.urgentInShift ? Math.round((t.urgent / t.urgentInShift) * 100) : 100}%"></i></div>
        <table class="kv kv-rep">
          ${kvRow(state, 'mass', 'Масса вывоза', `${num(t.mass)} кг`)}
          ${kvRow(state, 'time', 'Время заездов', `${num(t.time)} мин`)}
          ${kvRow(state, 'points', 'Площадок обслужено', `${served} из ${t.pointsInShift}`)}
          <tr><td>Подтверждено водителями</td><td><b>${t.completedPoints}</b></td><td></td></tr>
          <tr><td>Срочных под риском</td><td><b class="${plan.deferred.some((d) => d.urgent) ? 'risk-text' : ''}">${plan.deferred.filter((d) => d.urgent).length}</b></td><td></td></tr>
        </table>
        ${state.breakdown ? breakdown(state) : '<p class="hint">Нажмите на строку — откроется, из каких площадок сложилось число.</p>'}
        <div class="rep-actions">
          <button class="btn btn-outline" data-action="export-csv">${icon('download')} Скачать итоги (CSV)</button>
          <button class="btn btn-ghost" data-action="export">${icon('download')} Отчёт с журналом (JSON)</button>
        </div>
      </div>
      ${journal(state)}
      </div>
      <div class="col-right">
        ${why(state)}
        ${checks(state)}
      </div>
    </div>
    ${modes(state)}
    ${experiment(state)}
  </section>`;
}

function kvRow(state, key, label, value) {
  const open = state.breakdown === key;
  return `<tr class="kv-click${open ? ' is-open' : ''}" data-action="breakdown" data-key="${key}" tabindex="0"><td>${label}</td><td><b>${value}</b></td><td>${icon(open ? 'x' : 'arrow')}</td></tr>`;
}

function breakdown(state) {
  const plan = state.plan;
  const key = state.breakdown;
  const rows = plan.trucks.flatMap((t) => [
    ...t.completed.map((c) => ({ ...c, truck: t.index, status: 'вывезено' })),
    ...t.planned.map((p) => ({ ...p, truck: t.index, status: 'в плане' })),
  ]);
  const total =
    key === 'mass'
      ? `${rows.map((r) => num(r.mass)).join(' + ') || '0'} = <b>${num(rows.reduce((s, r) => s + r.mass, 0))} кг</b>`
      : key === 'time'
        ? `${rows.map((r) => num(r.time)).join(' + ') || '0'} = <b>${num(rows.reduce((s, r) => s + r.time, 0))} мин</b>`
        : `${rows.length} ${siteWord(rows.length)} в плане и истории; не вошли: ${plan.deferred.map((d) => esc(d.id)).join(', ') || 'нет'}`;
  return `<div class="bd">
    <table class="bd-table">${rows
      .map((r) => `<tr><td>${tchip(r.truck)}</td><td><b>${esc(r.id)}</b> ${esc(r.name || '')}</td><td>${r.status}</td><td class="r${key === 'mass' ? ' is-key' : ''}">${num(r.mass)} кг</td><td class="r${key === 'time' ? ' is-key' : ''}">${num(r.time)} мин</td></tr>`)
      .join('')}</table>
    <p class="bd-total">Итого: ${total}</p>
  </div>`;
}

function why(state) {
  const f = state.explain?.funnel;
  const plan = state.plan;
  const label = plan.trucks.map((t) => `${truckLabel(t.index)}: ${stopsLine(t)}`).join('<span class="sep">·</span>');
  return `<div class="card">
    <h3>Почему выбран этот план</h3>
    <p class="why-plan">${label}</p>
    ${
      f
        ? `<ol class="funnel">${f.stages
            .map(
              (s, i) => `<li style="--k:${i}"><b>${s.count.toLocaleString('ru-RU')}</b><span>${esc(s.label)}${s.value != null ? ` · ${s.key === 'urgent' ? `${s.value} ${urgentWord(s.value)}` : s.key === 'mass' ? `${num(s.value)} кг` : `${num(s.value)} мин`}` : ''}</span></li>`,
            )
            .join('')}</ol>
      <p class="muted small">Критерии по порядку: больше срочных → больше масса → меньше время → первый по алфавиту список ID.</p>
      ${moreUrgent(state.explain?.more, plan.trucks.length > 1)}`
        : '<p class="muted">Вариантов слишком много для наглядной воронки — план найден точным методом ветвей и границ.</p>'
    }
    ${verifyBadge(state)}
  </div>`;
}

function checks(state) {
  const runs = state.checks ?? [];
  const results = runs.map((r) => {
    try {
      return { ...r, ...r.run() };
    } catch (err) {
      return { ...r, pass: false, actual: err.message };
    }
  });
  const ok = results.filter((r) => r.pass).length;
  return `<div class="card">
    <div class="card-head"><h3>Контрольные прогоны задания</h3><span class="pill ${ok === results.length ? 'pill-done' : 'pill-bad'}">${ok} из ${results.length} совпадают</span></div>
    <ul class="checks">${results
      .map(
        (r) => `<li class="${r.pass ? '' : 'is-fail'}"><span class="ck">${icon(r.pass ? 'check' : 'x')}</span>
        <div><b>${esc(r.title)}</b><small>${esc(r.source)} · ожидается: ${esc(r.expected)}</small></div>
        <button class="btn btn-ghost btn-sm" data-action="open-check" data-check="${esc(r.key)}">${icon('play')} Открыть</button></li>`,
      )
      .join('')}</ul>
  </div>`;
}

function modes(state) {
  const shift = state.committed;
  const k = shift.trucks.length;
  const free = shift.points.length - shift.completed.length;
  const ref = (k + 1) ** free <= 600000 ? bruteForce(shift) : null;
  const rows = ['A', 'B', 'C'].map((key) => {
    const plan = planShift(shift, { algorithm: key });
    const check = verifyPlan(shift, plan.raw.lists);
    const optimal = ref && plan.totals.urgent === ref.urgent && plan.totals.mass === ref.mass && plan.totals.time === ref.time;
    return { key, plan, check, optimal };
  });
  const gap = k > 1 ? explainModeGap(shift, rows[1].plan, rows[2].plan) : null;
  const one = k === 1;
  const done = shift.trucks.map((t) => shift.completed.filter((c) => c.truckId === t.id).map((c) => `${c.pointId}✓`));
  return `<div class="card" id="modes">
    <div class="card-head"><h3>${one ? 'Обход по порядку ID против оптимума · эта смена' : 'Совместный план против раздельного · эта смена'}</h3><span class="muted small">эталон — полный перебор назначений</span></div>
    <div class="table-wrap"><table class="modes">
      <thead><tr><th>Режим</th>${shift.trucks.map((_, i) => `<th>${truckLabel(i)}</th>`).join('')}<th class="r">Срочные</th><th class="r">Масса</th><th class="r">Время</th><th>Итог</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr class="${r.key === 'C' ? 'is-main' : ''}"><td><span class="mode">${r.key}</span>${esc(one && r.key === 'B' ? 'Раздельно (одна машина — как C)' : one && r.key === 'C' ? 'Точная оптимизация' : ALGORITHMS[r.key].title)}</td>
          ${r.plan.trucks.map((t) => `<td><span class="stops">${stopsLine(t)}</span></td>`).join('')}
          <td class="r"><b>${r.plan.totals.urgent}</b></td><td class="r">${num(r.plan.totals.mass)} кг</td><td class="r">${num(r.plan.totals.time)} мин</td>
          <td>${ref ? (r.optimal ? `<span class="ok-text">${icon('check')} оптимально</span>` : `<span class="risk-text">${icon('x')} хуже эталона</span>`) : ''}${r.check.violations.length || r.check.duplicates ? ` <span class="bad">${icon('alert')} нарушения</span>` : ''}</td></tr>`,
        )
        .join('')}
      ${ref ? `<tr class="is-ref"><td><span class="mode">=</span>Эталон · перебор</td>${ref.lists.map((ids, i) => `<td>${[...(done[i] ?? []), ...ids].join(' + ') || '—'}</td>`).join('')}<td class="r"><b>${ref.urgent}</b></td><td class="r">${num(ref.mass)} кг</td><td class="r">${num(ref.time)} мин</td><td class="muted small">${ref.enumerated.toLocaleString('ru-RU')} ${plural(ref.enumerated, 'назначение', 'назначения', 'назначений')}</td></tr>` : ''}
      </tbody>
    </table></div>
    ${gap ? `<div class="gap"><b>Почему раздельный режим B проиграл:</b><ol>${gap.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ol></div>` : k > 1 ? '<p class="muted small">На этой смене B и C дают одинаковый итог. Откройте «Контрпример K–P» в списке смен — там раздельный план теряет срочную площадку.</p>' : ''}
  </div>`;
}

function experiment(state) {
  const exp = state.compare;
  if (!exp) return '';
  const s = exp.summary;
  return `<div class="card">
    <div class="card-head"><h3>Эксперимент · 4 смены × 3 прогона</h3><span class="muted small">npm run experiment · ${new Date(exp.generatedAt).toLocaleDateString('ru-RU')}</span></div>
    <div class="exp">${['A', 'B', 'C']
      .map((key) => {
        const m = s.modes[key];
        return `<div class="exp-row${key === 'C' ? ' is-main' : ''}"><span class="mode">${key}</span><span class="exp-name">${esc(ALGORITHMS[key].title)}</span>
          <div class="exp-bar"><i data-w="${(m.optimal / s.runs) * 100}%"></i></div>
          <b>${m.optimal} из ${s.runs}</b><small>потеряно срочных ${m.lostUrgent} · нарушений ${m.violations}</small></div>`;
      })
      .join('')}</div>
  </div>`;
}

function journal(state) {
  const items = [...state.log].reverse().slice(0, 14);
  return `<div class="card">
    <div class="card-head"><h3>Журнал смены</h3><span class="muted small">${state.log.length > 14 ? `последние 14 из ${state.log.length}` : `${state.log.length} ${plural(state.log.length, 'запись', 'записи', 'записей')}`} · каждый расчёт хранит исходные условия</span></div>
    <ol class="journal">${items
      .map((e) => {
        const r = e.result;
        return `<li class="j-${e.kind}"><time>${clock(e.at)}</time><div><b>${esc(e.title)}</b>
          <small>${r.trucks.map((t, i) => `${truckLabel(i)}: ${[...t.done.map((x) => x + '✓'), ...t.planned].join(' + ') || '—'}`).join(' · ')} → ${r.urgent} ${urgentWord(r.urgent)}, ${num(r.mass)} кг, ${num(r.time)} мин</small></div></li>`;
      })
      .join('')}</ol>
  </div>`;
}
