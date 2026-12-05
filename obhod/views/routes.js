// «Маршруты» — рейсы машин: таблица слева, выбранный рейс справа (карта, остановки по времени,
// подтверждение вывоза, факт заезда) и отложенные площадки с точной причиной.

import { clock, esc, hhmm, icon, num, siteWord, truckLabel } from '../lib/util.js';
import { fixNeed, loadBar, stopsLine, tchip } from './parts.js';
import { mapHud } from './shift.js';

function tripStatus(t, state) {
  const d = state.showDelta ? state.lastDiff?.trucks?.[t.index] : null;
  if (t.locked) return ['bad', 'Превышение'];
  if (d && (d.added.length || d.removed.length)) return ['new', 'Обновлён'];
  if (!t.planned.length && t.completed.length) return ['done', 'Завершён'];
  if (!t.planned.length) return ['idle', 'Без заездов'];
  if (t.completed.length) return ['go', 'В пути'];
  return ['go', 'Готов к выезду'];
}

export function renderRoutes(state) {
  const plan = state.plan;
  if (!plan) return '';
  const ti = Math.min(state.routeTruck, plan.trucks.length - 1);
  const t = plan.trucks[ti];
  const campus = state.geo?.campus;
  return `
  <section class="page page-routes">
    <div class="routes-grid">
      <div class="col-left">
        <div class="card">
          <h1>Маршруты</h1>
          <p class="sub">${esc(campus?.short ?? '')} · смена с ${hhmm(0)}</p>
          <table class="trips">
            <thead><tr><th>Рейс</th><th>Площадки</th><th>Загрузка</th><th>Статус</th></tr></thead>
            <tbody>${plan.trucks
              .map((x) => {
                const [tone, label] = tripStatus(x, state);
                const n = x.planned.length + x.completed.length;
                return `<tr class="${x.index === ti ? 'is-on' : ''}" data-action="route-truck" data-index="${x.index}" tabindex="0">
                  <td>${tchip(x.index)} <b>${esc(x.name || truckLabel(x.index))}</b></td>
                  <td><b class="big">${n}</b> <span class="stops">${stopsLine(x)}</span></td>
                  <td><small>${num(x.usedMass)}/${num(x.massLimit)} кг<br>${num(x.usedTime)}/${num(x.timeLimit)} мин</small></td>
                  <td><span class="pill pill-${tone}">${label}</span></td>
                </tr>`;
              })
              .join('')}</tbody>
          </table>
          ${summaryLine(state)}
        </div>
        ${deferredCard(state)}
      </div>
      <div class="card trip-card">
        <div class="trip-head">
          <h1>Рейс ${truckLabel(ti)}</h1>
          <div class="seg">${plan.trucks.map((x) => `<button class="${x.index === ti ? 'is-on' : ''}" data-action="route-truck" data-index="${x.index}">${truckLabel(x.index)}</button>`).join('')}</div>
        </div>
        <div class="trip-body">
          <div class="trip-map"><div class="map-slot"></div>${mapHud(state)}</div>
          <div class="trip-stops" data-keep-scroll="stops">
            <h3>Остановки рейса</h3>
            ${stopsList(t, state)}
          </div>
        </div>
        <div class="trip-foot">
          ${loadBar('mass', t)}${loadBar('time', t)}
          <div class="trip-rem${t.locked ? ' is-bad' : ''}">${t.locked ? `${icon('lock')} Новые заезды запрещены` : `Остаток: <b>${num(t.remainingMass)} кг · ${num(t.remainingTime)} мин</b>`}</div>
        </div>
        ${timeline(state)}
      </div>
    </div>
  </section>`;
}

function summaryLine(state) {
  const d = state.showDelta ? state.lastDiff : null;
  if (!d) return `<p class="trips-note">${icon('info')} Нажмите на рейс, чтобы открыть остановки. Подтверждение вывоза пересчитывает план по остатку.</p>`;
  const f = d.fleet;
  const parts = [];
  if (f.added.length) parts.push(`добавлены ${f.added.join(', ')}`);
  if (f.dropped.length) parts.push(`выпали ${f.dropped.join(', ')}`);
  if (f.completed.length) parts.push(`вывезены ${f.completed.join(', ')}`);
  if (!parts.length) return '';
  return `<div class="trips-cta"><span>${esc(parts.join(' · '))}</span><a class="btn btn-dark" href="#/shift" data-go="shift">На карту смены ${icon('arrow')}</a></div>`;
}

function stopsList(t, state) {
  let clockMin = 0;
  const rows = [];
  for (const c of t.completed) {
    const editing = state.editFact === c.id;
    const differs = c.mass !== c.planMass || c.time !== c.planTime;
    rows.push(`<li class="st st-done" data-point="${esc(c.id)}">
      <span class="st-dot">${icon('check')}</span>
      <div class="st-main"><b>${esc(c.id)} · ${esc(c.name || '')}</b>
        <small>вывоз подтверждён${c.at ? ` · отмечено ${clock(c.at)}` : ''} · ${num(c.mass)} кг · ${num(c.time)} мин${differs ? ` <em>факт; по сводке ${num(c.planMass)} кг · ${num(c.planTime)} мин</em>` : ''}</small>
        ${
          editing
            ? `<div class="fact"><label>Масса<input data-fact="${esc(c.id)}:mass" value="${num(c.mass)}" inputmode="decimal"> кг</label>
              <label>Время<input data-fact="${esc(c.id)}:time" value="${num(c.time)}" inputmode="decimal"> мин</label>
              <button class="btn btn-dark btn-sm" data-action="fact-save" data-point="${esc(c.id)}">Сохранить</button>
              <button class="btn btn-link btn-sm" data-action="fact-cancel">Отмена</button></div>`
            : ''
        }
      </div>
      <div class="st-act">
        ${editing ? '' : `<button class="btn btn-ghost btn-sm" data-action="fact-edit" data-point="${esc(c.id)}" title="Записать фактические массу и время" ${state.dirty ? 'disabled' : ''}>${icon('edit')} Факт</button>`}
        <button class="btn btn-ghost btn-sm" data-action="undo" data-point="${esc(c.id)}" title="Отменить отметку вывоза" aria-label="Отменить отметку вывоза ${esc(c.id)}" ${state.dirty ? 'disabled' : ''}>${icon('undo')}</button>
      </div>
    </li>`);
    clockMin += c.time;
  }
  t.planned.forEach((p, i) => {
    const from = clockMin;
    clockMin += p.time;
    rows.push(`<li class="st${p.urgent ? ' st-urg' : ''}${i === 0 ? ' st-next' : ''}" data-point="${esc(p.id)}">
      <span class="st-dot t${t.index + 1}">${esc(p.id)}</span>
      <div class="st-main"><b>${esc(p.name || 'Площадка ' + p.id)}</b>
        <small><span class="nw">${num(p.fill)} %</span> · <span class="nw">${num(p.mass)} кг</span> · <span class="nw">${num(p.time)} мин с возвратом</span></small></div>
      <div class="st-time">${hhmm(from)}<small>–${hhmm(clockMin)}</small></div>
      <div class="st-act"><button class="btn btn-lime btn-sm" data-action="complete" data-point="${esc(p.id)}" data-truck="${esc(t.id)}" ${state.dirty || t.locked ? 'disabled' : ''}>${icon('check')} Выполнен</button></div>
    </li>`);
  });
  if (!rows.length) return '<p class="muted">В рейсе нет заездов.</p>';
  return `<ol class="stops-list">${rows.join('')}</ol>`;
}

function deferredCard(state) {
  const plan = state.plan;
  if (!plan.deferred.length) return `<div class="card card-soft"><h3>Отложенных площадок нет</h3><p class="muted">Вывозятся все площадки смены.</p></div>`;
  const fleet = plan.trucks.length > 1;
  const sorted = [...plan.deferred].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.fill - a.fill);
  return `<div class="card">
    <h3>Не вошли в рейсы · ${plan.deferred.length} ${siteWord(plan.deferred.length)}</h3>
    <ul class="deferred">${sorted
      .map(
        (d) => `<li class="${d.urgent ? 'is-urg' : ''}" data-point="${esc(d.id)}">
        <div class="df-head"><span class="df-id">${esc(d.id)}</span><b>${esc(d.name || '')}</b><span class="df-fill">${num(d.fill)} %${d.urgent ? ' · срочная' : ''}</span></div>
        <div class="df-rows">${d.blockers
          .map((b, i) => {
            const who = fleet ? tchip(i) : '';
            if (b.locked) return `<div class="df-row">${who}<span class="bad">лимит уже превышен — заезды запрещены</span></div>`;
            return `<div class="df-row">${who}
              <span class="${b.massShort > 0 ? 'bad' : 'ok'}">груз ${num(d.mass)} ${b.massShort > 0 ? '>' : '≤'} свободно ${num(Math.max(0, b.freeMass))} кг</span>
              <span class="${b.timeShort > 0 ? 'bad' : 'ok'}">время ${num(d.time)} ${b.timeShort > 0 ? '>' : '≤'} свободно ${num(Math.max(0, b.freeTime))} мин</span>
              ${d.urgent && (b.massShort > 0 || b.timeShort > 0) ? `<button class="btn btn-ghost btn-sm" data-action="try-fix" data-point="${esc(d.id)}" data-truck-index="${i}">${fixNeed(b)} · проверить</button>` : ''}
            </div>`;
          })
          .join('')}</div>
      </li>`,
      )
      .join('')}</ul>
  </div>`;
}

/** Таймлайн смены: блоки заездов каждой машины по минутам от выезда. */
function timeline(state) {
  const plan = state.plan;
  const max = Math.max(...plan.trucks.map((t) => Math.max(t.timeLimit, t.usedTime)), 1);
  const ticks = [];
  // Не больше ~8 подписей на шкале, даже для длинной смены.
  const stepMin = [5, 10, 15, 30, 60, 120, 240, 480].find((st) => max / st <= 8) ?? Math.ceil(max / 8);
  for (let m = 0; m <= max; m += stepMin) ticks.push(`<span style="left:${(m / max) * 100}%">${hhmm(m)}</span>`);
  return `<div class="tl">
    <div class="tl-head"><h3>Таймлайн смены</h3><small>заезды подряд: база → площадка → база</small></div>
    ${plan.trucks
      .map((t) => {
        let at = 0;
        const blocks = [
          ...t.completed.map((c) => ({ id: c.id, time: c.time, done: true })),
          ...t.planned.map((p) => ({ id: p.id, time: p.time, urg: p.urgent })),
        ]
          .map((b) => {
            const left = (at / max) * 100;
            at += b.time;
            return `<i class="tl-b t${t.index + 1}${b.done ? ' is-done' : ''}${b.urg ? ' is-urg' : ''}" style="left:${left}%;width:${(b.time / max) * 100}%" title="${esc(b.id)}: ${num(b.time)} мин">${esc(b.id)}</i>`;
          })
          .join('');
        return `<div class="tl-row">${tchip(t.index)}<div class="tl-track">${blocks}<s style="left:${(t.timeLimit / max) * 100}%" title="лимит ${num(t.timeLimit)} мин"></s></div></div>`;
      })
      .join('')}
    <div class="tl-ticks">${ticks.join('')}</div>
  </div>`;
}
