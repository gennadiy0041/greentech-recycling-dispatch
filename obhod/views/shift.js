// «Смена» — главный экран диспетчера: карта рейсов и правая панель, которая всегда отвечает
// на один вопрос: всё ли вывозим, что под риском и что сделать прямо сейчас.

import { loopDistance } from '../lib/map.js';
import { clock, esc, icon, num, plural, siteWord, truckLabel, urgentWord } from '../lib/util.js';
import { changeStrip, delta, fixNeed, loadBar, moreUrgent, stopsLine, tchip, verifyBadge } from './parts.js';
import { rowName } from './shell.js';

export function renderShift(state) {
  const plan = state.plan;
  if (!plan) return '<div class="page"><p class="muted">Загрузка смены…</p></div>';
  const t = plan.totals;
  const onLine = plan.trucks.filter((x) => !x.locked).length;
  const capMass = plan.trucks.reduce((s, x) => s + x.massLimit, 0);
  const campus = state.geo?.campus;
  return `
  <section class="page page-shift">
    <header class="page-head">
      <div>
        <h1>Обзор смены</h1>
        <p class="sub">${esc(campus?.short ?? 'Кампус')} · ${esc(campus?.city ?? '')} · ${esc(state.committed.name)}</p>
      </div>
      <div class="head-stats">
        ${stat(`<b>${t.urgent}/${t.urgentInShift}</b> срочных в плане`, t.urgentInShift ? t.urgent / t.urgentInShift : 1, t.urgent < t.urgentInShift ? 'warn' : '')}
        ${stat(`<b>${num(t.mass)}</b> из ${num(capMass)} кг в рейсах`, capMass ? t.mass / capMass : 0, t.mass > capMass ? 'bad' : '')}
        ${stat(`<b>${num(t.time)}</b> мин заездов`, plan.trucks.reduce((s, x) => s + x.timeLimit, 0) ? t.time / plan.trucks.reduce((s, x) => s + x.timeLimit, 0) : 0)}
        ${stat(`<b>${onLine}/${plan.trucks.length}</b> ${plural(plan.trucks.length, 'машина', 'машины', 'машин')} на линии`, plan.trucks.length ? onLine / plan.trucks.length : 0, onLine < plan.trucks.length ? 'bad' : '')}
      </div>
    </header>
    <div class="shift-grid">
      <div class="map-card">
        <div class="map-slot"></div>
        ${mapHud(state)}
        ${legend(state)}
        ${pointCard(state)}
      </div>
      <aside class="side" data-keep-scroll="side-${panelMode(state)}">${side(state)}</aside>
    </div>
  </section>`;
}

const stat = (label, ratio, tone = '') =>
  `<div class="hstat ${tone ? `is-${tone}` : ''}"><span>${label}</span><div class="hbar"><i data-w="${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%"></i></div></div>`;

export function mapHud(state) {
  const b = state.mapBase ?? 'sat';
  return `<div class="map-hud">
    <div class="base-toggle" role="group" aria-label="Подложка карты">
      <button class="${b === 'sat' ? 'is-on' : ''}" data-action="base" data-base="sat">Спутник</button>
      <button class="${b === 'dark' ? 'is-on' : ''}" data-action="base" data-base="dark">Схема</button>
    </div>
    <span class="map-tag">${icon('pin')} Астана · EXPO · ${esc(state.geo?.campus?.short ?? '')}</span>
  </div>`;
}

function legend(state) {
  const two = state.plan.trucks.length > 1;
  return `<div class="legend">
    <span><i class="lg-line t1"></i>Рейс М1</span>
    ${two ? '<span><i class="lg-line t2"></i>Рейс М2</span>' : ''}
    ${state.whatIf ? '<span><i class="lg-line prop"></i>Предложение</span>' : ''}
    <span><i class="lg-dot risk"></i>Под риском</span>
    <span><i class="lg-dot done"></i>Вывезено</span>
    <small>Каждый заезд: база → площадка → база</small>
  </div>`;
}

/* ------------------------------------------------------------ карточка площадки на карте */

function pointCard(state) {
  const id = state.selected;
  if (!id) return '';
  const plan = state.plan;
  const p = state.committed.points.find((x) => x.id === id);
  if (!p) return '';
  const site = state.geo?.sites.get(id);
  const dist = site ? loopDistance(state.geo.base, site) : null;
  const doneT = plan.trucks.find((t) => t.completed.some((c) => c.id === id));
  const planT = plan.trucks.find((t) => t.planned.some((c) => c.id === id));
  const def = plan.deferred.find((d) => d.id === id);
  let status = '';
  let action = '';
  if (doneT) {
    const c = doneT.completed.find((x) => x.id === id);
    status = `${tchip(doneT.index)} вывоз подтверждён${c.at ? ` в ${clock(c.at)}` : ''}`;
    action = `<button class="btn btn-ghost btn-sm" data-action="undo" data-point="${esc(id)}">${icon('undo')} Отменить</button>`;
  } else if (planT) {
    status = `${tchip(planT.index)} в рейсе ${truckLabel(planT.index)}`;
    action = `<button class="btn btn-lime btn-sm" data-action="complete" data-point="${esc(id)}" data-truck="${esc(planT.id)}" ${state.dirty || planT.locked ? 'disabled' : ''}>${icon('check')} Вывоз выполнен</button>`;
  } else if (def) {
    status = def.urgent ? '<span class="risk-text">под риском — не хватает места в рейсах</span>' : '<span class="muted">отложена — не срочная</span>';
    const ti = state.fixTruck[id] ?? def.fix?.index ?? -1;
    const b = def.blockers[ti];
    if (def.urgent && b && !b.locked) action = `<button class="btn btn-dark btn-sm" data-action="try-fix" data-point="${esc(id)}" data-truck-index="${ti}">Проверить вариант ${truckLabel(ti)} ${icon('arrow')}</button>`;
  }
  return `<div class="pcard">
    <button class="pcard-x" data-action="select" data-point="${esc(id)}" aria-label="Закрыть">${icon('x')}</button>
    <div class="pcard-id ${p.fill >= 85 ? 'urg' : ''}">${esc(id)}</div>
    <div class="pcard-body">
      <b>${esc(p.name || 'Площадка ' + id)}</b>
      <small>${esc(site?.place ?? '')}</small>
      <div class="pcard-figs"><span><b>${num(p.fill)}</b> %${p.fill >= 85 ? ' · срочная' : ''}</span><span><b>${num(p.mass)}</b> кг</span><span><b>${num(p.time)}</b> мин с возвратом</span>${dist ? `<span>≈ <b>${num(Math.round(dist / 100) / 10)}</b> км по улицам</span>` : ''}</div>
      <div class="pcard-status">${status}</div>
    </div>
    ${action ? `<div class="pcard-act">${action}</div>` : ''}
  </div>`;
}

/* ------------------------------------------------------------ правая панель */

/** Состояние панели: прокрутка сохраняется, только пока панель показывает то же самое. */
function panelMode(state) {
  if (state.errors.length) return 'errors';
  if (state.whatIf) return `whatif-${state.whatIf.title}`;
  if (state.dirty) return 'dirty';
  return state.plan.deferred.some((d) => d.urgent) ? 'risk' : 'ok';
}

function side(state) {
  const plan = state.plan;
  const blocks = [];
  if (state.problems.length) blocks.push(problemsBlock(state));
  if (state.errors.length) blocks.push(errorsBlock(state));
  else if (state.whatIf) blocks.push(proposalBlock(state));
  else if (state.dirty) blocks.push(dirtyBlock(state));
  else {
    blocks.push(changeStrip(state));
    const locked = plan.trucks.filter((t) => t.locked);
    const risk = plan.deferred.filter((d) => d.urgent);
    if (locked.length) blocks.push(lockedBlock(locked));
    // Пустой план: причина — превышение (если все машины заблокированы) или нехватка остатка лимитов.
    // Обычное завершение смены (срочных под риском нет) — не тревога, а спокойная сводка.
    if (plan.noFeasibleVisits && locked.length < plan.trucks.length) blocks.push(risk.length || !plan.totals.completedPoints ? emptyBlock(plan) : doneBlock(plan));
    blocks.push(risk.length ? riskBlock(state, risk) : okBlock(state));
  }
  if (!state.whatIf) blocks.push(tripsBlock(state));
  blocks.push(`<div class="side-foot">${verifyBadge(state)}</div>`);
  return blocks.filter(Boolean).join('');
}

function okBlock(state) {
  const plan = state.plan;
  const t = plan.totals;
  const free = plan.trucks.length > 1;
  return `<section class="sp sp-ok">
    <div class="sp-title">${icon('shield', 'class="ic ic-ok"')}<h2>${t.urgentInShift ? 'Все срочные площадки в плане' : 'Срочных площадок нет'}</h2></div>
    <p class="sp-sub">${t.urgentInShift ? `${plural(t.urgent, 'Вывозится', 'Вывозятся', 'Вывозятся')} ${t.urgent}&nbsp;из&nbsp;${t.urgentInShift} ${plural(t.urgentInShift, 'срочной площадки', 'срочных площадок', 'срочных площадок')}.` : 'Срочных нет — план максимизирует массу вывоза.'} ${plan.deferred.length ? `${plural(plan.deferred.length, 'Отложена', 'Отложены', 'Отложено')} ${plan.deferred.length} ${plural(plan.deferred.length, 'несрочная площадка', 'несрочные площадки', 'несрочных площадок')}: ${plan.deferred.map((d) => esc(d.id)).join(', ')}.` : 'Вывозятся все площадки.'}</p>
    <dl class="answers">
      <dt>Кто что забирает</dt>
      <dd>${plan.trucks.map((tr) => `<div class="ans-row">${tchip(tr.index)}<span class="stops">${stopsLine(tr)}</span><small>${num(tr.usedMass)} кг · ${num(tr.usedTime)} мин</small></div>`).join('')}</dd>
      <dt>Срочная остаётся</dt><dd class="ok-text">нет</dd>
      <dt>Что изменить, чтобы забрать</dt><dd class="muted">ничего</dd>
    </dl>
    <div class="sp-actions">
      <a class="btn btn-dark btn-wide" href="#/routes" data-go="routes">Открыть рейсы ${icon('arrow')}</a>
      ${free ? `<button class="btn btn-link" data-action="delay">${icon('clock')} Что если ${truckLabel(plan.trucks.length - 1)} задержится на 10 минут?</button>` : ''}
    </div>
  </section>`;
}

function riskBlock(state, risk) {
  const plan = state.plan;
  const fleet = plan.trucks.length > 1;
  const first = risk[0];
  const open = first.blockers.map((b, i) => (b.locked ? -1 : i)).filter((i) => i >= 0);
  const ti = state.fixTruck[first.id] ?? first.fix?.index ?? open[0];
  const b = ti != null && ti >= 0 ? first.blockers[ti] : null;
  const truck = b ? plan.trucks[ti] : null;
  return `<section class="sp sp-risk">
    <div class="sp-title">${icon('alert', 'class="ic ic-risk"')}<h2>${risk.length} ${siteWord(risk.length)} под риском</h2></div>
    <p class="sp-sub">${risk.length === 1 ? 'Срочной площадке' : 'Срочным площадкам'} не хватает места в рейсах до конца смены.</p>
    <ul class="risk-list">${risk
      .map(
        (d) => `<li data-action="select" data-point="${esc(d.id)}"><i></i><b>${esc(d.id)}</b> ${esc(d.name || '')}<span>${num(d.fill)} %</span>
        <small>${fleet ? d.blockers.map((x, i) => `${truckLabel(i)} — ${x.locked ? 'превышен лимит' : `не хватает ${fixNeed(x) || '—'}`}`).join(' · ') : `не хватает ${fixNeed(d.blockers[0]) || '—'}`}</small></li>`,
      )
      .join('')}</ul>
    ${
      b
        ? `<div class="sp-sep"></div>
    <h3 class="sp-h">Забрать ${esc(first.id)}: ${fleet ? `рейс ${truckLabel(ti)}` : 'поднять лимит'}</h3>
    <table class="kv">
      <tr><td>Нужно вывезти</td><td><b>${num(first.mass)} кг · ${num(first.time)} мин</b></td></tr>
      <tr><td>Свободно в машине</td><td><b>${num(Math.max(0, b.freeMass))} кг · ${num(Math.max(0, b.freeTime))} мин</b></td></tr>
      <tr class="kv-key"><td>К лимиту ${truckLabel(ti)}</td><td><b>${fixNeed(b) || 'не нужно'}</b></td></tr>
    </table>
    <div class="sp-actions">
      <button class="btn btn-dark btn-wide" data-action="try-fix" data-point="${esc(first.id)}" data-truck-index="${ti}">Проверить вариант ${icon('arrow')}</button>
      ${open.length > 1 ? `<button class="btn btn-link" data-action="fix-next" data-point="${esc(first.id)}">Выбрать другую машину</button>` : ''}
    </div>
    <p class="sp-note">Вариант откроется рядом с текущим планом — применяете, только если устраивает. ${truck ? `Сейчас ${truckLabel(ti)}: ${num(truck.usedMass)}/${num(truck.massLimit)} кг, ${num(truck.usedTime)}/${num(truck.timeLimit)} мин.` : ''}</p>`
        : '<p class="sp-note bad">Новые заезды запрещены: лимиты ниже уже выполненного.</p>'
    }
    ${moreUrgent(state.explain?.more, fleet)}
  </section>`;
}

function proposalBlock(state) {
  const w = state.whatIf;
  const cur = state.plan;
  const next = w.plan;
  const f = w.diff?.fleet ?? { dropped: [], added: [], moved: [] };
  const dl = w.diff?.delta ?? { urgent: 0, mass: 0, time: 0 };
  const kept = cur.trucks.flatMap((t) => t.completed.map((c) => c.id));
  const name = (id) => esc(w.shift.points.find((p) => p.id === id)?.name ?? '');
  const lockedNext = next.trucks.filter((t) => t.locked);
  const lostUrgent = f.dropped.filter((id) => cur.trucks.some((t) => t.planned.some((p) => p.id === id && p.urgent)));
  return `<section class="sp sp-prop">
    <p class="eyebrow">Сравнить с текущим планом · ещё не применено</p>
    <h2 class="sp-big">${esc(w.title)}</h2>
    <ul class="facts">
      ${f.dropped.map((id) => `<li class="f-out"><i></i>Выпадет <b>${esc(id)}</b> ${name(id)}${lostUrgent.includes(id) ? ' <em>срочная</em>' : ''}</li>`).join('')}
      ${f.added.map((id) => `<li class="f-in"><i></i>Добавится <b>${esc(id)}</b> ${name(id)}</li>`).join('')}
      ${f.moved.map((m) => `<li class="f-move"><i></i><b>${esc(m.id)}</b> перейдёт ${truckLabel(m.from)} → ${truckLabel(m.to)}</li>`).join('')}
      ${kept.length ? `<li class="f-keep"><i></i>Уже вывезено и сохраняется: <b>${kept.map(esc).join(', ')}</b></li>` : ''}
      ${!f.dropped.length && !f.added.length && !f.moved.length ? '<li class="f-keep"><i></i>Состав рейсов не меняется</li>' : ''}
    </ul>
    <table class="kv kv-cmp">
      <tr><th></th><th>Сейчас</th><th>Вариант</th><th></th></tr>
      <tr><td>Срочные в плане</td><td>${cur.totals.urgent}</td><td><b>${next.totals.urgent}</b></td><td>${delta(dl.urgent)}</td></tr>
      <tr><td>Масса вывоза</td><td>${num(cur.totals.mass)} кг</td><td><b>${num(next.totals.mass)} кг</b></td><td>${delta(dl.mass, ' кг')}</td></tr>
      <tr><td>Время заездов</td><td>${num(cur.totals.time)} мин</td><td><b>${num(next.totals.time)} мин</b></td><td>${delta(dl.time, ' мин', true)}</td></tr>
    </table>
    <div class="cmp-trucks">${next.trucks
      .map(
        (t) => `<div class="cmp-truck">${tchip(t.index)}<span class="stops">${stopsLine(t)}</span>
        <small>${num(t.usedMass)}/${num(t.massLimit)} кг · ${num(t.usedTime)}/${num(t.timeLimit)} мин${t.locked ? ' · <b class="bad">превышение</b>' : ''}</small></div>`,
      )
      .join('')}</div>
    ${lockedNext.length ? `<p class="sp-note bad">${icon('alert')} В варианте лимит ниже уже израсходованного: ${lockedNext.map((t) => truckLabel(t.index)).join(', ')} — новые заезды запрещены.</p>` : ''}
    <div class="sp-actions">
      <button class="btn btn-dark btn-wide" data-action="whatif-apply">Применить вариант ${icon('arrow')}</button>
      <button class="btn btn-link" data-action="whatif-revert">Вернуться к текущему плану</button>
    </div>
    <p class="sp-note">На карте янтарным пунктиром — новые заезды варианта; у площадки, которая выпадет, метка «выпадет». Enter — применить, Esc — вернуться.</p>
  </section>`;
}

function dirtyBlock(state) {
  return `<section class="sp sp-dirty">
    <div class="sp-title">${icon('edit')}<h2>Данные смены изменены</h2></div>
    <ul class="facts">${state.pendingChanges.map((c) => `<li class="f-keep"><i></i>${esc(c)}</li>`).join('')}</ul>
    <p class="sp-sub">На карте пока действующий план. Сравните, что изменится, или пересчитайте сразу.</p>
    <div class="sp-actions">
      <button class="btn btn-dark btn-wide" data-action="whatif">Сравнить с текущим планом ${icon('arrow')}</button>
      <button class="btn btn-link" data-action="recalc">Пересчитать без сравнения</button>
    </div>
  </section>`;
}

function errorsBlock(state) {
  return `<section class="sp sp-bad">
    <div class="sp-title">${icon('alert', 'class="ic ic-bad"')}<h2>Ошибки во вводе</h2></div>
    <p class="sp-sub">План не пересчитан. На карте — последний корректный план${state.lastCalcAt ? ` от ${clock(state.lastCalcAt)}` : ''}.</p>
    <ul class="err-list">${state.errors
      .slice(0, 6)
      .map((e) => `<li><button class="btn btn-ghost btn-sm" data-action="focus" data-target="${esc(e.path)}">${icon('edit')} ${esc(rowName(e.path, state))}</button><span>${esc(e.message)}</span></li>`)
      .join('')}</ul>
  </section>`;
}

function doneBlock(plan) {
  const left = plan.deferred.map((d) => esc(d.id)).join(', ');
  return `<section class="sp sp-ok">
    <div class="sp-title">${icon('check', 'class="ic ic-ok"')}<h2>Рейсы выполнены</h2></div>
    <p class="sp-sub">Новых заездов нет: оставшиеся несрочные площадки (${left}) не помещаются в остаток лимитов. Срочных под риском нет.</p>
  </section>`;
}

function lockedBlock(locked) {
  return `<section class="sp sp-bad">
    <div class="sp-title">${icon('lock', 'class="ic ic-bad"')}<h2>Превышение лимита</h2></div>
    ${locked
      .map((t) => {
        const parts = [];
        if (t.overflowMass > 0) parts.push(`груз ${num(t.completedMass)} кг при лимите ${num(t.massLimit)} — превышение <b>${num(t.overflowMass)} кг</b>`);
        if (t.overflowTime > 0) parts.push(`время ${num(t.completedTime)} мин при лимите ${num(t.timeLimit)} — превышение <b>${num(t.overflowTime)} мин</b>`);
        return `<p class="sp-sub">${tchip(t.index)} уже вывезено: ${parts.join('; ')}. Новые заезды этой машине запрещены.</p>`;
      })
      .join('')}
  </section>`;
}

function emptyBlock(plan) {
  const fleet = plan.trucks.length > 1;
  const shortest = [...plan.deferred].sort((a, b) => a.time - b.time)[0];
  const lightest = [...plan.deferred].sort((a, b) => a.mass - b.mass)[0];
  const free = plan.trucks
    .filter((t) => !t.locked)
    .map((t) => `${fleet ? truckLabel(t.index) + ': ' : ''}свободно ${num(Math.max(0, t.remainingMass))} кг и ${num(Math.max(0, t.remainingTime))} мин`)
    .join('; ');
  const has = plan.totals.completedPoints > 0;
  return `<section class="sp sp-bad">
    <div class="sp-title">${icon('alert', 'class="ic ic-bad"')}<h2>${has ? 'Новых заездов нет' : 'Нет доступных заездов — план пуст'}</h2></div>
    <p class="sp-sub">${free ? `Ни один заезд не помещается в оставшиеся лимиты (${free}). ` : ''}Самый короткий заезд — ${esc(shortest.id)}, ${num(shortest.time)} мин; самая лёгкая партия — ${esc(lightest.id)}, ${num(lightest.mass)} кг. ${has ? 'В итогах только уже вывезенное' : 'Итоги равны нулю'}; прежний план снят.</p>
  </section>`;
}

function problemsBlock(state) {
  return `<section class="sp sp-msg">
    <div class="sp-title">${icon('flag', 'class="ic ic-risk"')}<h2>Сообщения водителей</h2><button class="btn btn-link btn-sm" data-action="problems-clear">Прочитано</button></div>
    <ul class="msgs">${state.problems
      .slice(-3)
      .reverse()
      .map((m) => `<li>${tchip(m.truck)}<span>${esc(m.text)}${m.pointId ? ` · площадка <b>${esc(m.pointId)}</b>` : ''}</span><small>${clock(m.at)}</small></li>`)
      .join('')}</ul>
  </section>`;
}

function tripsBlock(state) {
  const plan = state.plan;
  return `<section class="sp sp-trips">
    <h3 class="sp-h">Рейсы ${plan.trucks.length > 1 ? 'машин' : 'машины'}</h3>
    ${plan.trucks
      .map(
        (t) => `<div class="trip-mini${t.locked ? ' is-locked' : ''}">
        <div class="trip-mini-head">${tchip(t.index)}<b>${esc(t.name || truckLabel(t.index))}</b><span class="stops">${stopsLine(t)}</span></div>
        <div class="trip-mini-bars">${loadBar('mass', t)}${loadBar('time', t)}</div>
        ${t.completed.length && !t.locked ? `<p class="after-done">После вывезенного остаётся <b>${num(t.massLimit - t.completedMass)}&nbsp;кг</b> и <b>${num(t.timeLimit - t.completedTime)}&nbsp;мин</b></p>` : ''}
      </div>`,
      )
      .join('')}
  </section>`;
}
