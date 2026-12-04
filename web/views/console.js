// Экран диспетчерской: условия смены слева, план и объяснение в центре, журнал справа.

import { describeBlockers } from '../../src/core/index.js';
import {
  binGlyph,
  esc,
  icon,
  MATERIALS,
  materialColor,
  num,
  plural,
  pointWord,
  time,
  truckLabel,
  truckVar,
  urgentWord,
} from '../lib/dom.js';

const URGENT = 85;
const isUrgentFill = (v) => Number(String(v).replace(',', '.')) >= URGENT;

/* ------------------------------------------------------------------ ввод */

export function renderInputs(state) {
  const d = state.draft;
  const n = d.trucks.length;
  return `
    <div class="input-head">
      <div>
        <p class="eyebrow">Условия смены</p>
        <div class="shift-title">${esc(d.name)}</div>
        ${d.source ? `<div class="shift-source">${esc(d.source)}</div>` : ''}
      </div>
    </div>

    <div class="block">
      <div class="section-title">
        <h3>Парк</h3>
        <div class="seg" role="group" aria-label="Число машин">
          <button data-action="fleet" data-count="1" aria-pressed="${n === 1}">1 машина</button>
          <button data-action="fleet" data-count="2" aria-pressed="${n === 2}">2 машины</button>
        </div>
      </div>
      <div class="fleet-grid">
        ${d.trucks.map((t, i) => truckRow(t, i, state)).join('')}
      </div>
    </div>

    <div class="block">
      <div class="section-title">
        <h3>Контейнеры</h3>
        <span class="eyebrow">срочно — от 85 %</span>
      </div>
      <table class="points-table">
        <colgroup>
          <col style="width:44px"><col><col style="width:100px"><col style="width:74px">
          <col style="width:60px"><col style="width:60px"><col style="width:70px"><col style="width:28px">
        </colgroup>
        <thead>
          <tr>
            <th>ID</th><th>Точка</th><th>Материал</th><th class="r">Запол.<small>%</small></th>
            <th class="r">Партия<small>кг</small></th><th class="r">Заезд<small>мин</small></th><th>План</th><th></th>
          </tr>
        </thead>
        <tbody>
          ${d.points.map((p, i) => pointRow(p, i, state)).join('')}
        </tbody>
      </table>
      <div class="table-foot">
        <button class="ghost-btn" data-action="add-point">${icon('plus')} Добавить точку</button>
        <div class="legend">
          <span><i style="background:var(--urgent)"></i>срочная</span>
          <span><i style="background:var(--m1)"></i>М1</span>
          ${n > 1 ? '<span><i style="background:var(--m2)"></i>М2</span>' : ''}
          <span><i style="background:var(--ink)"></i>выполнено</span>
        </div>
      </div>
    </div>

    <div class="block">
      <div class="section-title"><h3>Как считается план</h3><span class="eyebrow">правила кейса</span></div>
      <ol class="rules">
        <li><span><b>Максимум срочных точек</b> — заполнение от 85 % включительно.</span></li>
        <li><span><b>Максимум массы</b> вывоза при равном числе срочных.</span></li>
        <li><span><b>Минимум суммарного времени</b> заездов при равной массе.</span></li>
        <li><span><b>Список ID по алфавиту</b> — при полном совпадении (для двух машин: общий список, затем М1).</span></li>
      </ol>
      <p class="model-note">Каждый заезд — отдельный рейс «база → точка → база»: время заездов складывается, партия забирается целиком,
        одна точка — одной машиной. Выполненные заезды фиксируются, оптимизация идёт по остатку лимитов.</p>
    </div>

    <div class="commit-bar" id="commit-bar">${renderCommitBar(state)}</div>
  `;
}

function truckRow(t, i, state) {
  const err = (f) => (state.errorPaths.has(`trucks.${i}.${f}`) ? ' is-error' : '');
  const chg = (f) => (state.changedPaths.has(`trucks.${i}.${f}`) ? ' is-changed' : '');
  return `
    <div class="truck-row" style="--truck:${truckVar(i)}">
      <div class="truck-id">
        <span class="truck-badge">${truckLabel(i)}</span>
        <span class="truck-name">${esc(t.name)}</span>
      </div>
      <label class="field${err('massLimit')}${chg('massLimit')}" data-wrap="trucks.${i}.massLimit">
        <span>Масса</span>
        <input inputmode="decimal" autocomplete="off" data-path="trucks.${i}.massLimit" value="${esc(t.massLimit)}" aria-label="Лимит массы ${truckLabel(i)}, кг">
        <em>кг</em>
      </label>
      <label class="field${err('timeLimit')}${chg('timeLimit')}" data-wrap="trucks.${i}.timeLimit">
        <span>Время</span>
        <input inputmode="decimal" autocomplete="off" data-path="trucks.${i}.timeLimit" value="${esc(t.timeLimit)}" aria-label="Лимит времени ${truckLabel(i)}, мин">
        <em>мин</em>
      </label>
    </div>`;
}

function pointRow(p, i, state) {
  const done = state.draft.completed.find((c) => c.pointId === p.id);
  const locked = Boolean(done);
  const urgent = isUrgentFill(p.fill);
  const cls = (f) =>
    `${state.errorPaths.has(`points.${i}.${f}`) ? ' is-error' : ''}${state.changedPaths.has(`points.${i}.${f}`) ? ' is-changed' : ''}`;
  const ro = locked ? 'readonly tabindex="-1"' : '';
  const status = statusChip(p, state, done);
  const fillNum = Number(String(p.fill).replace(',', '.'));
  return `
    <tr data-point="${esc(p.id)}" class="${urgent ? 'is-urgent' : ''}${locked ? ' is-done' : ''}">
      <td><input class="cell id${cls('id')}" data-path="points.${i}.id" value="${esc(p.id)}" maxlength="10" ${ro} aria-label="ID точки ${i + 1}"></td>
      <td><input class="cell${cls('name')}" data-path="points.${i}.name" value="${esc(p.name)}" ${ro} aria-label="Название точки ${i + 1}"></td>
      <td class="mat" style="--mat:${materialColor(p.material)}">
        <select class="cell${cls('material')}" data-path="points.${i}.material" ${locked ? 'disabled' : ''} aria-label="Материал точки ${i + 1}">
          ${MATERIALS.map((m) => `<option ${m.key === p.material ? 'selected' : ''}>${m.key}</option>`).join('')}
          ${p.material && !MATERIALS.some((m) => m.key === p.material) ? `<option selected>${esc(p.material)}</option>` : ''}
        </select>
      </td>
      <td><div class="fill-cell">${binGlyph(fillNum, urgent)}<input class="cell num${cls('fill')}" inputmode="decimal" data-path="points.${i}.fill" value="${esc(p.fill)}" ${ro} aria-label="Заполнение точки ${i + 1}, %"></div></td>
      <td><input class="cell num${cls('mass')}" inputmode="decimal" data-path="points.${i}.mass" value="${esc(p.mass)}" ${ro} aria-label="Масса партии точки ${i + 1}, кг"></td>
      <td><input class="cell num${cls('time')}" inputmode="decimal" data-path="points.${i}.time" value="${esc(p.time)}" ${ro} aria-label="Время заезда точки ${i + 1}, мин"></td>
      <td>${status}</td>
      <td>${
        locked
          ? `<span class="row-action" title="Выполненный заезд нельзя удалить" style="opacity:.6">${icon('lock')}</span>`
          : `<button class="row-action" data-action="remove-point" data-index="${i}" title="Удалить точку" aria-label="Удалить точку ${esc(p.id)}">${icon('x')}</button>`
      }</td>
    </tr>`;
}

function statusChip(p, state, done) {
  if (done) {
    const ti = state.draft.trucks.findIndex((t) => t.id === done.truckId);
    return `<span class="status done" title="Выполнено машиной ${truckLabel(ti)}">${icon('check')}${truckLabel(ti)}</span>`;
  }
  const plan = state.plan;
  if (!plan) return '';
  const ti = plan.trucks.findIndex((t) => t.planned.some((x) => x.id === p.id));
  if (ti >= 0) return `<span class="status t${ti + 1}">${truckLabel(ti)}</span>`;
  const deferred = plan.deferred.find((x) => x.id === p.id);
  if (deferred) {
    return deferred.urgent
      ? '<span class="status skip-urgent" title="Срочная точка не поместилась — причина в блоке «Отложенные точки»">отложена</span>'
      : '<span class="status skip">отложена</span>';
  }
  return '<span class="status skip" title="Новая точка — нажмите «Пересчитать»">новая</span>';
}

export function renderCommitBar(state) {
  const errors = state.errors;
  if (errors.length) {
    return `
      <div class="commit-row">
        <div class="commit-note is-error"><strong>${errors.length} ${plural(errors.length, 'ошибка', 'ошибки', 'ошибок')} ввода.</strong>
          Исправьте отмеченные поля — на экране остаётся последний корректный план.</div>
        <button class="primary" data-action="recalc" disabled>Пересчитать <kbd>Enter</kbd></button>
      </div>
      <ul class="error-list">
        ${errors
          .slice(0, 6)
          .map(
            (e) =>
              `<li><button data-action="focus" data-path="${esc(e.path)}"><span class="where">${esc(fieldName(e.path, state))}</span>${esc(e.message)}</button></li>`,
          )
          .join('')}
      </ul>`;
  }
  if (state.dirty) {
    const list = state.pendingChanges.slice(0, 3).map(esc).join('; ');
    return `
      <div class="commit-row">
        <div class="commit-note"><strong>Есть непересчитанные изменения.</strong> ${list}${state.pendingChanges.length > 3 ? '…' : ''}</div>
        <button class="primary is-armed" data-action="recalc">Пересчитать <kbd>Enter</kbd></button>
      </div>`;
  }
  return `
    <div class="commit-row">
      <div class="commit-note">План соответствует данным${state.lastCalcAt ? ` · расчёт в ${time(state.lastCalcAt)}` : ''}.
        Измените показания или лимиты и пересчитайте.</div>
      <button class="primary" data-action="recalc">Пересчитать <kbd>Enter</kbd></button>
    </div>`;
}

function fieldName(path, state) {
  if (path === 'points') return 'Контейнеры';
  if (path === 'trucks') return 'Парк';
  const [kind, index, field] = path.split('.');
  if (kind === 'trucks') return `${truckLabel(Number(index))} · ${field === 'massLimit' ? 'масса' : 'время'}`;
  if (kind === 'points') {
    const p = state.draft.points[Number(index)];
    const names = { id: 'ID', fill: 'заполнение', mass: 'масса', time: 'заезд', name: 'название', material: 'материал' };
    return `Строка ${Number(index) + 1}${p?.id ? ` (${p.id})` : ''} · ${names[field] ?? field}`;
  }
  return path;
}

/* ------------------------------------------------------------------ план */

export function renderPlan(state) {
  const plan = state.plan;
  if (!plan) return '<p class="muted">Загрузите смену.</p>';
  const fleet = plan.trucks.length > 1;
  const label = plan.trucks
    .map((t) => {
      const all = [...t.completed.map((c) => `${c.id}✓`), ...t.planned.map((p) => p.id)];
      const txt = all.length ? all.join(' + ') : 'без заездов';
      return fleet ? `${truckLabel(t.index)}: ${txt}` : txt;
    })
    .join('  ·  ');
  const stale = state.dirty || state.errors.length > 0;
  const verified = state.verification;
  return `
    <div class="plan-head">
      <div>
        <p class="eyebrow">${fleet ? 'План двух рейсов · совместная оптимизация' : 'План рейса · точная оптимизация'}</p>
        <h2>${esc(label)}</h2>
      </div>
      <div class="verdict${stale ? ' is-stale' : ''}" title="${esc(verified?.title ?? '')}">${renderVerdict(state)}</div>
    </div>
    ${plan.noFeasibleVisits ? emptyPlanBlock(plan) : ''}
    ${kpis(state)}
    <div class="trucks">${plan.trucks.map((t) => truckCard(t, plan)).join('')}</div>
    ${renderWhy(state)}
    <div class="log-inline">${renderLog(state)}</div>
  `;
}

export function renderVerdict(state) {
  const stale = state.dirty || state.errors.length > 0;
  const verified = state.verification;
  const text = stale
    ? state.errors.length
      ? 'Ошибка ввода · показан последний корректный план'
      : 'Данные изменены · план по прежним условиям'
    : state.plan && state.plan.stats.exact === false
      ? 'Перебор прерван по времени · показан лучший найденный план'
      : verified?.ok
      ? `Оптимально · сверено перебором ${verified.enumerated.toLocaleString('ru-RU')} вариантов`
      : verified
        ? 'Расхождение с перебором!'
        : 'Точный метод ветвей и границ';
  return `<span class="dot"></span>${text}`;
}

function emptyPlanBlock(plan) {
  const fleet = plan.trucks.length > 1;
  const shortest = [...plan.deferred].sort((a, b) => a.time - b.time)[0];
  const lightest = [...plan.deferred].sort((a, b) => a.mass - b.mass)[0];
  const locked = plan.trucks.filter((t) => t.locked);
  let why = '';
  if (locked.length === plan.trucks.length) {
    const over = locked
      .map((t) => {
        const parts = [];
        if (t.overflowMass > 0) parts.push(`${num(t.completedMass)} кг при лимите ${num(t.massLimit)} — превышение ${num(t.overflowMass)} кг`);
        if (t.overflowTime > 0) parts.push(`${num(t.completedTime)} мин при лимите ${num(t.timeLimit)} — превышение ${num(t.overflowTime)} мин`);
        return `${fleet ? truckLabel(t.index) + ': ' : ''}${parts.join('; ')}`;
      })
      .join('. ');
    why = `Уже выполненные заезды превышают новый лимит (${over}). Добавление заездов запрещено.`;
  } else {
    const free = plan.trucks
      .filter((t) => !t.locked)
      .map((t) => `${fleet ? truckLabel(t.index) + ': ' : ''}свободно ${num(Math.max(0, t.remainingMass))} кг и ${num(Math.max(0, t.remainingTime))} мин`)
      .join('; ');
    why = `Ни один заезд не помещается в оставшиеся лимиты (${free}). Самый короткий заезд — ${esc(shortest.id)}, ${num(shortest.time)} мин; самая лёгкая партия — ${esc(lightest.id)}, ${num(lightest.mass)} кг.`;
  }
  const hasHistory = plan.totals.completedPoints > 0;
  return `
    <div class="empty-plan">
      ${icon('ban')}
      <div>
        <h3>${hasHistory ? 'Новых заездов нет' : 'Нет доступных заездов — план пуст'}</h3>
        <div>${why} ${hasHistory ? 'В итогах остаются только уже выполненные заезды' : 'Итоги равны нулю'}; прежний план снят.</div>
      </div>
    </div>`;
}

function kpis(state) {
  const { plan, prevPlan } = state;
  const t = plan.totals;
  const delta = (cur, prev, unit, invert = false) => {
    if (!prevPlan || !state.showDelta) return '';
    const dlt = Math.round((cur - prev) * 100) / 100;
    if (dlt === 0) return '';
    const good = invert ? dlt < 0 : dlt > 0;
    return `<span class="delta ${good ? 'up' : 'down'}">${dlt > 0 ? '+' : '−'}${num(Math.abs(dlt))}${unit}</span>`;
  };
  const p = prevPlan?.totals;
  const urgentIds = plan.trucks.flatMap((tr) => [...tr.completed, ...tr.planned]).filter((x) => x.urgent).map((x) => x.id);
  const byTruck = (key) => plan.trucks.map((tr) => num(tr[key])).join(' + ');
  const flash = (key) => (state.flash.has(key) ? ' flash' : '');
  return `
    <div class="kpis">
      <div class="kpi urgent${flash('urgent')}">
        <div class="kpi-label">Срочные точки</div>
        <div class="kpi-value">${t.urgent}<small>из ${t.urgentInShift}</small>${delta(t.urgent, p?.urgent, '')}</div>
        <div class="urgent-pips">${Array.from({ length: t.urgentInShift }, (_, i) => `<i class="${i < t.urgent ? 'on' : ''}"></i>`).join('')}</div>
        <div class="kpi-foot">${urgentIds.length ? 'вывозим: ' + urgentIds.map(esc).join(', ') : 'срочные не вывозятся'}</div>
      </div>
      <div class="kpi${flash('mass')}">
        <div class="kpi-label">Масса</div>
        <div class="kpi-value">${num(t.mass)}<small>кг</small>${delta(t.mass, p?.mass, ' кг')}</div>
        <div class="kpi-foot">${plan.trucks.length > 1 ? 'по машинам: ' + byTruck('usedMass') : 'лимит ' + num(plan.trucks[0].massLimit) + ' кг'}</div>
      </div>
      <div class="kpi${flash('time')}">
        <div class="kpi-label">Время заездов</div>
        <div class="kpi-value">${num(t.time)}<small>мин</small>${delta(t.time, p?.time, ' мин', true)}</div>
        <div class="kpi-foot">${plan.trucks.length > 1 ? 'по машинам: ' + byTruck('usedTime') : 'лимит ' + num(plan.trucks[0].timeLimit) + ' мин'}</div>
      </div>
      <div class="kpi${flash('points')}">
        <div class="kpi-label">Точки</div>
        <div class="kpi-value">${t.points}<small>из ${t.pointsInShift}</small></div>
        <div class="kpi-foot">${t.completedPoints ? `${t.completedPoints} ${plural(t.completedPoints, 'выполнена', 'выполнены', 'выполнено')} · ` : ''}${plan.deferred.length} ${plural(plan.deferred.length, 'отложена', 'отложены', 'отложено')}</div>
      </div>
    </div>`;
}

function truckCard(t, plan) {
  const fleet = plan.trucks.length > 1;
  const lockNote = t.locked
    ? `<div class="lock-note">${icon('lock')}<div><b>Превышение лимита уже выполненными заездами:</b>
        ${t.overflowMass > 0 ? `масса ${num(t.completedMass)} кг при лимите ${num(t.massLimit)} — превышение <b>${num(t.overflowMass)} кг</b>` : ''}
        ${t.overflowMass > 0 && t.overflowTime > 0 ? '; ' : ''}
        ${t.overflowTime > 0 ? `время ${num(t.completedTime)} мин при лимите ${num(t.timeLimit)} — превышение <b>${num(t.overflowTime)} мин</b>` : ''}.
        Добавление новых заездов запрещено.</div></div>`
    : '';
  const stops = [
    ...t.completed.map((c) => stopRow(c, t, true)),
    ...t.planned.map((p) => stopRow(p, t, false)),
  ].join('');
  return `
    <article class="truck-card${t.locked ? ' is-locked' : ''}" style="--truck:${truckVar(t.index)}" data-truck="${esc(t.id)}">
      <header class="truck-card-head">
        <span class="truck-badge">${truckLabel(t.index)}</span>
        <div>
          <h3>${esc(t.name)}</h3>
          <div class="limits">лимит ${num(t.massLimit)} кг · ${num(t.timeLimit)} мин</div>
        </div>
        <div class="free">${
          t.locked
            ? `<span style="color:var(--danger);font-weight:700">превышение</span><br><b style="color:var(--danger)">${[t.overflowMass > 0 ? `${num(t.overflowMass)} кг` : '', t.overflowTime > 0 ? `${num(t.overflowTime)} мин` : ''].filter(Boolean).join(' · ')}</b>`
            : `остаток после рейса<br><b>${num(t.remainingMass)} кг · ${num(t.remainingTime)} мин</b>`
        }</div>
      </header>
      ${lockNote}
      <div class="gauges">
        ${gauge(t, 'mass')}
        ${gauge(t, 'time')}
      </div>
      ${
        stops
          ? `<ul class="stops">${stops}</ul>`
          : `<div class="stops-empty">${t.locked ? 'Новые заезды запрещены.' : `Заездов нет: ни одна свободная точка не помещается${fleet ? ' в эту машину' : ''}.`}</div>`
      }
    </article>`;
}

function niceStep(max) {
  const raw = max / 8;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  return steps.find((s) => s >= raw) ?? 1000;
}

function gauge(t, kind) {
  const isMass = kind === 'mass';
  const limit = isMass ? t.massLimit : t.timeLimit;
  const used = isMass ? t.usedMass : t.usedTime;
  const unit = isMass ? 'кг' : 'мин';
  const items = [
    ...t.completed.map((c) => ({ ...c, done: true })),
    ...t.planned.map((p) => ({ ...p, done: false })),
  ];
  const scale = Math.max(limit, used, 1);
  const pct = (v) => (v / scale) * 100;
  const segs = items
    .map((it) => {
      const v = isMass ? it.mass : it.time;
      const w = pct(v);
      const tip = `${it.id} · ${it.name || 'точка'} — ${num(v)} ${unit}${it.done ? ' (выполнено)' : ''}${it.urgent ? ', срочная' : ''}`;
      return `<div class="seg-bar${it.done ? ' is-done' : ''}${it.urgent ? ' is-urgent' : ''}" data-point="${esc(it.id)}" data-key="${esc(t.id)}:${kind}:${esc(it.id)}" data-tip="${esc(tip)}" style="width:${w}%">${w > 6 ? esc(it.id) : ''}</div>`;
    })
    .join('');
  const step = niceStep(scale);
  let ticks = '';
  for (let v = 0; v <= scale + 1e-9; v += step) {
    const major = Math.round(v / step) % 2 === 0;
    ticks += `<i class="${major ? 'major' : ''}" style="left:${pct(v)}%"></i>`;
    if (major && Math.abs(v - limit) > step * 0.9) ticks += `<span style="left:${pct(v)}%">${num(v)}</span>`;
  }
  ticks += `<span class="lim" style="left:${pct(limit)}%">лимит ${num(limit)}</span>`;
  const over = used > limit;
  const overZone = over
    ? `<div class="over-zone" style="left:${pct(limit)}%;width:${pct(used - limit)}%"></div>`
    : '';
  const rem = limit - used;
  return `
    <div class="gauge">
      <div class="gauge-label">${isMass ? 'Масса' : 'Время'}<b>${unit}</b></div>
      <div class="gauge-body">
        <div class="track">
          <div class="track-fill">${segs}</div>
          ${overZone}
          <div class="limit-line" style="left:calc(${pct(limit)}% - 1px)"></div>
        </div>
        <div class="ticks">${ticks}</div>
      </div>
      <div class="gauge-value${over ? ' is-over' : ''}">${num(used)} / ${num(limit)} ${unit}
        <small>${over ? `превышение ${num(used - limit)} ${unit}` : `остаток ${num(rem)} ${unit}`}</small>
      </div>
    </div>`;
}

function stopRow(p, t, done) {
  const meta = [
    p.material ? esc(p.material) : '',
    `${num(p.fill)} %`,
    p.urgent ? '<span class="urg">срочная</span>' : '',
    done && p.at ? `выполнено в ${time(p.at)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const action = done
    ? `<button class="done-btn undo" data-action="undo" data-point="${esc(p.id)}" title="Вернуть точку в план">${icon('undo')} Отменить</button>`
    : `<button class="done-btn" data-action="complete" data-point="${esc(p.id)}" data-truck="${esc(t.id)}" title="Заезд выполнен: груз и время фиксируются">${icon('check')} Выполнен</button>`;
  return `
    <li class="stop${done ? ' is-done' : ''}${p.urgent ? ' is-urgent' : ''}" data-point="${esc(p.id)}">
      <span class="stop-id">${esc(p.id)}</span>
      <div class="stop-main">
        <div class="stop-name">${esc(p.name || 'Точка ' + p.id)}${done ? ' <span class="muted small">· выполнено</span>' : ''}</div>
        <div class="stop-meta">${meta}</div>
      </div>
      <div class="stop-figure">${num(p.mass)}<small>кг</small></div>
      <div class="stop-figure">${num(p.time)}<small>мин</small></div>
      ${action}
    </li>`;
}

/* ------------------------------------------------------------------ почему */

function renderWhy(state) {
  const { plan, explain } = state;
  const fleet = plan.trucks.length > 1;
  return `
    <div class="why-grid">
      <section class="card">
        <div class="section-title"><h3>Почему выбран этот план</h3><span class="eyebrow">критерии по порядку</span></div>
        ${explain?.funnel ? funnel(explain.funnel, plan) : '<p class="muted small">Вариантов слишком много для наглядного перечня — план найден точным методом ветвей и границ.</p>'}
        ${explain?.funnel ? alternatives(explain.funnel, fleet, plan) : ''}
      </section>
      <section class="card">
        <div class="section-title"><h3>Отложенные точки</h3><span class="eyebrow">какой лимит мешает</span></div>
        ${deferredList(plan)}
        ${moreUrgent(explain?.more, fleet)}
      </section>
    </div>`;
}

function funnel(f, plan) {
  const st = f.stages;
  const tieBroken = st[3].count > 1;
  const v = (s) => {
    if (s.key === 'urgent') return `${s.value} ${urgentWord(s.value)}`;
    if (s.key === 'mass') return `${num(s.value)} кг`;
    if (s.key === 'time') return `${num(s.value)} мин`;
    return '';
  };
  const lastLabel = tieBroken ? 'выбран по алфавиту ID' : 'единственный лучший';
  return `
    <div class="funnel">
      ${st
        .slice(0, 4)
        .map(
          (s) => `<div class="funnel-step"><div class="funnel-count">${s.count}</div>
            <div class="funnel-label">${esc(s.label)}</div>${s.value !== null ? `<div class="funnel-value">${v(s)}</div>` : ''}</div>`,
        )
        .join('')}
      <div class="funnel-step"><div class="funnel-count">1</div><div class="funnel-label">План · ${lastLabel}</div>
        <div class="funnel-value">${plan.totals.urgent} · ${num(plan.totals.mass)} кг · ${num(plan.totals.time)} мин</div></div>
    </div>`;
}

const LOST = {
  urgent: 'меньше срочных',
  mass: 'меньше массы',
  time: 'дольше',
  tie: 'равен · правило алфавита',
};

function alternatives(f, fleet, plan) {
  const listCell = (ids, i) => {
    const done = plan.trucks[i].completed.map((c) => c.id);
    const doneChip = done.length
      ? `<span class="chip done" style="--truck:${truckVar(i)}" title="выполнено">${done.map(esc).join('+')}✓</span>`
      : '';
    const newChip = ids.length
      ? `<span class="chip" style="--truck:${truckVar(i)}">${ids.map(esc).join('+')}</span>`
      : done.length
        ? ''
        : '<span class="chip empty">—</span>';
    return doneChip + newChip;
  };
  return `
    <table class="alts">
      <thead><tr>
        ${fleet ? '<th>М1</th><th>М2</th>' : '<th>Новые заезды</th>'}
        <th class="r">Срочные</th><th class="r">Масса</th><th class="r">Время</th><th>Итог</th>
      </tr></thead>
      <tbody>
        ${f.alternatives
          .map(
            (a) => `<tr class="${a.chosen ? 'is-chosen' : ''}">
              ${a.lists.map((ids, i) => `<td>${listCell(ids, i)}</td>`).join('')}
              <td class="r num">${a.urgent}</td><td class="r num">${num(a.mass)} кг</td><td class="r num">${num(a.time)} мин</td>
              <td>${a.chosen ? '<b>выбран</b>' : `<span class="lose ${a.lostOn}">${LOST[a.lostOn]}</span>`}</td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>
    <p class="muted small" style="margin:8px 0 0">Всего допустимых вариантов: ${f.total}. Показаны лучшие; выполненные заезды учтены в итогах.</p>`;
}

function deferredList(plan) {
  const fleet = plan.trucks.length > 1;
  if (!plan.deferred.length) {
    return '<p class="muted small" style="margin:0">Отложенных точек нет — вывозятся все свободные контейнеры.</p>';
  }
  const sorted = [...plan.deferred].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.fill - a.fill);
  return `<ul class="reason-list">${sorted
    .map((d) => {
      const rows = d.blockers
        .map((b, i) => {
          const badge = fleet ? `<span class="truck-badge" style="--truck:${truckVar(i)};height:18px;min-width:24px;font-size:11px">${truckLabel(i)}</span>` : '';
          if (b.locked) return `<div class="blocker">${badge}<span class="need bad">лимит уже превышен — заезды запрещены</span></div>`;
          const mass = `<span class="need ${b.massShort > 0 ? 'bad' : 'ok'}">масса <b>${num(d.mass)}</b> ${b.massShort > 0 ? '&gt;' : '≤'} свободно <b>${num(Math.max(0, b.freeMass))}</b> кг</span>`;
          const tm = `<span class="need ${b.timeShort > 0 ? 'bad' : 'ok'}">время <b>${num(d.time)}</b> ${b.timeShort > 0 ? '&gt;' : '≤'} свободно <b>${num(Math.max(0, b.freeTime))}</b> мин</span>`;
          return `<div class="blocker">${badge}${mass}${tm}</div>`;
        })
        .join('');
      return `<li class="reason${d.urgent ? ' is-urgent' : ''}" data-point="${esc(d.id)}">
        <span class="rid">${esc(d.id)}</span>
        <div>
          <div class="reason-title">${esc(d.name || 'Точка ' + d.id)}${d.urgent ? `<span class="tag">срочная · ${num(d.fill)} %</span>` : `<span class="muted small"> · ${num(d.fill)} %</span>`}</div>
          <div class="muted small">${esc(summary(d, fleet))}</div>
          <div class="blockers">${rows}</div>
        </div>
      </li>`;
    })
    .join('')}</ul>`;
}

function summary(d, fleet) {
  const words = (b) => {
    if (b.locked) return 'лимит превышен';
    if (b.massShort > 0 && b.timeShort > 0) return 'ни по массе, ни по времени';
    if (b.massShort > 0) return `мешает лимит массы (не хватает ${num(b.massShort)} кг)`;
    if (b.timeShort > 0) return `мешает лимит времени (не хватает ${num(b.timeShort)} мин)`;
    return 'помещается';
  };
  if (!fleet) return `Не добавить в готовый план: ${words(d.blockers[0])}.`;
  return `Не добавить в готовые рейсы: ${d.blockers.map((b, i) => `${truckLabel(i)} — ${words(b)}`).join('; ')}.`;
}

function moreUrgent(more, fleet) {
  if (!more) return '';
  if (more.allUrgentPlanned) {
    return `<div class="more-set" style="margin-top:12px"><div class="more-set-head">${icon('check', 'width="16" height="16" style="color:var(--ok)"')} Все свободные срочные точки уже в плане</div></div>`;
  }
  const sets = more.sets
    .map((s) => {
      const parts = s.split
        .map((p) => {
          const bad = [];
          if (p.overMass > 0) bad.push(`масса ${num(p.mass)} кг при свободных ${num(Math.max(0, p.freeMass))} — не хватает ${num(p.overMass)} кг`);
          if (p.overTime > 0) bad.push(`время ${num(p.time)} мин при свободных ${num(Math.max(0, p.freeTime))} — не хватает ${num(p.overTime)} мин`);
          const who = fleet ? `${esc(p.truckName)} (${p.ids.join('+')}): ` : '';
          return bad.length ? `${who}${bad.join('; ')}` : `${who}помещается`;
        })
        .join(' · ');
      return `<div class="more-set"><div class="more-set-head"><span class="ids">${s.ids.join(' + ')}</span>
        <span class="lose urgent">${s.feasible ? 'помещается' : 'не помещается'}</span></div>
        <div class="small muted" style="margin-top:3px">${parts}</div></div>`;
    })
    .join('');
  return `<div style="margin-top:14px">
    <div class="eyebrow" style="margin-bottom:2px">Почему не ${more.target} ${urgentWord(more.target)} из свободных</div>
    ${sets}
    ${fleet ? '<p class="muted small" style="margin:6px 0 0">Для каждого набора показано распределение по машинам с наименьшим превышением.</p>' : ''}
  </div>`;
}

/* ------------------------------------------------------------------ журнал */

export function renderLog(state) {
  const items = [...state.log].reverse();
  return `
    <div class="log">
      <div class="section-title"><h3>Журнал смены</h3><span class="eyebrow">${state.log.length} ${plural(state.log.length, 'запись', 'записи', 'записей')}</span></div>
      <p class="muted small" style="margin:0">Каждый расчёт хранит исходные условия рядом с результатом. Выполненные заезды остаются в истории.</p>
      <ol class="timeline">${items.map(logEvent).join('')}</ol>
    </div>`;
}

function logEvent(e) {
  const cond = e.conditions;
  const trucks = cond.trucks
    .map((t, i) => {
      const changed = e.changes?.some((c) => c.truck === t.id);
      return `<span class="${changed ? 'changed' : ''}">${truckLabel(i)} ${num(t.massLimit)} кг / ${num(t.timeLimit)} мин</span>`;
    })
    .join('');
  const done = cond.completed.length
    ? `<span>выполнено: ${cond.completed.map((c) => `${esc(c.pointId)}·${truckLabel(cond.trucks.findIndex((t) => t.id === c.truckId))}`).join(', ')}</span>`
    : '';
  const r = e.result;
  const lists = r.trucks
    .map((t, i) => `${r.trucks.length > 1 ? truckLabel(i) + ': ' : ''}${[...t.done, ...t.planned].join('+') || '—'}`)
    .join(' · ');
  const changes = e.changes?.length
    ? `<div>${e.changes.map((c) => esc(c.text)).join('; ')}</div>`
    : '';
  const diffRows = (e.diff?.trucks ?? []).filter((x) => x.added.length || x.removed.length || x.completed?.length);
  const diff = diffRows.length
    ? `<div>${diffRows
        .map((x) => {
          const who = r.trucks.length > 1 ? `${truckLabel(r.trucks.findIndex((t) => t.id === x.truckId))}: ` : '';
          const parts = [
            ...(x.completed ?? []).map((id) => `✓${id} в историю`),
            ...x.removed.map((id) => `−${id}`),
            ...x.added.map((id) => `+${id}`),
          ];
          return `${esc(who)}${esc(parts.join(' '))}`;
        })
        .join('; ')}</div>`
    : '';
  return `
    <li class="event ${e.kind}">
      <div class="event-time">${time(e.at)}</div>
      <div class="event-title">${esc(e.title)}</div>
      <div class="event-body">
        ${changes}
        <div class="cond">${trucks}${done}</div>
        <div><b>${esc(lists)}</b> → ${r.urgent} ${urgentWord(r.urgent)}, ${num(r.mass)} кг, ${num(r.time)} мин${r.locked.length ? ` · <span style="color:var(--danger)">превышение: ${r.locked.join(', ')}</span>` : ''}</div>
        ${diff}
        <details><summary>Исходные условия</summary>${snapshot(cond)}</details>
      </div>
    </li>`;
}

function snapshot(cond) {
  return `<table class="snapshot">
    <thead><tr><th>ID</th><th>%</th><th>кг</th><th>мин</th></tr></thead>
    <tbody>${cond.points.map((p) => `<tr><td>${esc(p.id)}</td><td>${num(p.fill)}</td><td>${num(p.mass)}</td><td>${num(p.time)}</td></tr>`).join('')}</tbody>
  </table>`;
}

export { describeBlockers };
