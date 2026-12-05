// Общие элементы экранов: метки машин, полосы загрузки, изменения плана.

import { esc, icon, num, plural, truckLabel, urgentWord } from '../lib/util.js';

export const tchip = (i, extra = '') => `<span class="tchip t${i + 1}" ${extra}>${truckLabel(i)}</span>`;

/** Полоса «использовано / лимит» с выполненной частью и превышением. */
export function loadBar(kind, t) {
  const limit = kind === 'mass' ? t.massLimit : t.timeLimit;
  const done = kind === 'mass' ? t.completedMass : t.completedTime;
  const used = kind === 'mass' ? t.usedMass : t.usedTime;
  const rem = kind === 'mass' ? t.remainingMass : t.remainingTime;
  const unit = kind === 'mass' ? 'кг' : 'мин';
  const max = Math.max(limit, used, 0.0001);
  const pct = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  const over = rem < 0;
  return `<div class="lbar${over ? ' is-over' : ''}">
    <div class="lbar-head"><span>${kind === 'mass' ? 'Груз' : 'Время'}</span><b>${num(used)} <small>/ ${num(limit)} ${unit}</small></b></div>
    <div class="lbar-track"><i class="lbar-plan t${t.index + 1}" data-w="${pct(used)}"></i><i class="lbar-done" data-w="${pct(done)}"></i><s style="left:${pct(limit)}"></s></div>
    <div class="lbar-foot">${over ? `<b class="bad">превышение ${num(-rem)} ${unit}</b>` : `свободно ${num(rem)} ${unit}`}</div>
  </div>`;
}

export function delta(v, unit = '', invert = false) {
  if (!v) return `<span class="dl dl-0">±0${unit}</span>`;
  const good = invert ? v < 0 : v > 0;
  return `<span class="dl ${good ? 'dl-up' : 'dl-down'}">${v > 0 ? '+' : '−'}${num(Math.abs(v))}${unit}</span>`;
}

/** Состав рейса: выполненные ✓ и запланированные площадки. */
export function stopsLine(t) {
  const parts = [...t.completed.map((c) => `<span class="stop done">${icon('check')}${esc(c.id)}</span>`), ...t.planned.map((p) => `<span class="stop${p.urgent ? ' urg' : ''}">${esc(p.id)}</span>`)];
  return parts.length ? parts.join('<i class="plus">+</i>') : '<span class="muted">без заездов</span>';
}

export const fixNeed = (b) =>
  [b.massShort > 0 ? `+${num(b.massShort)} кг` : '', b.timeShort > 0 ? `+${num(b.timeShort)} мин` : ''].filter(Boolean).join(' и ');

/**
 * «Почему не больше срочных»: наборы из (срочных в плане + 1) свободных срочных площадок и для каждого —
 * распределение по машинам с наименьшим превышением (whyNotMoreUrgent из ядра). Например,
 * «A + C — масса 55 кг при свободных 50, не хватает 5 кг».
 */
export function moreUrgent(more, fleet) {
  if (!more || more.allUrgentPlanned || !more.sets?.length) return '';
  const rows = more.sets
    .map((s) => {
      const parts = s.split
        .map((p) => {
          const bad = [];
          if (p.overMass > 0) bad.push(`масса ${num(p.mass)} кг при свободных ${num(Math.max(0, p.freeMass))} — не хватает <b>${num(p.overMass)} кг</b>`);
          if (p.overTime > 0) bad.push(`время ${num(p.time)} мин при свободных ${num(Math.max(0, p.freeTime))} — не хватает <b>${num(p.overTime)} мин</b>`);
          const who = fleet ? `${esc(p.truckName)}${p.ids?.length ? ` (${p.ids.join('+')})` : ''}: ` : '';
          return bad.length ? `${who}${bad.join('; ')}` : `${who}помещается`;
        })
        .join(' · ');
      return `<li><b class="ids">${s.ids.join(' + ')}</b><span>${parts}</span></li>`;
    })
    .join('');
  return `<details class="more" open>
    <summary>Почему не ${more.target} ${urgentWord(more.target)}</summary>
    <ul>${rows}</ul>
  </details>`;
}

export function verifyBadge(state) {
  const v = state.verification;
  const stale = state.dirty || state.errors.length;
  if (stale) return `<span class="badge badge-warn">${icon('alert')} План по прежним данным</span>`;
  if (state.plan?.stats.exact === false) return `<span class="badge badge-warn">${icon('alert')} Перебор прерван по времени — лучший найденный план</span>`;
  if (v?.ok) return `<span class="badge badge-ok" title="Независимый перебор: ${v.feasible} допустимых, ${v.optimal} оптимальных">${icon('shield')} Оптимально · сверено перебором ${v.enumerated.toLocaleString('ru-RU')} ${plural(v.enumerated, 'варианта', 'вариантов', 'вариантов')}</span>`;
  if (v) return `<span class="badge badge-bad">${icon('alert')} Расхождение с перебором</span>`;
  return `<span class="badge badge-ok">${icon('shield')} Точный метод ветвей и границ</span>`;
}

/** Плашка «что изменилось при последнем пересчёте». */
export function changeStrip(state) {
  const d = state.showDelta ? state.lastDiff : null;
  if (!d) return '';
  const f = d.fleet;
  const parts = [];
  if (f.completed.length) parts.push(`<span class="chg chg-done">${icon('check')} вывезено: <b>${f.completed.map(esc).join(', ')}</b></span>`);
  if (f.undone.length) parts.push(`<span class="chg">${icon('undo')} отметка снята: <b>${f.undone.map(esc).join(', ')}</b></span>`);
  if (f.dropped.length) parts.push(`<span class="chg chg-out">${icon('x')} выпала: <b>${f.dropped.map(esc).join(', ')}</b></span>`);
  if (f.added.length) parts.push(`<span class="chg chg-in">${icon('plus')} добавилась: <b>${f.added.map(esc).join(', ')}</b></span>`);
  if (f.moved.length) parts.push(`<span class="chg">${icon('arrow')} перешла: <b>${f.moved.map((m) => `${esc(m.id)} ${truckLabel(m.from)}→${truckLabel(m.to)}`).join(', ')}</b></span>`);
  if (!parts.length) return '';
  return `<div class="change-strip"><span class="eyebrow">План обновлён</span>${parts.join('')}</div>`;
}
