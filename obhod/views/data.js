// «Площадки» и «Автопарк» — ввод смены: показания контейнеров и лимиты машин.
// Поля редактируются прямо в таблице; Enter — пересчитать, «Сравнить» — увидеть вариант до применения.

import { esc, icon, materialColor, MATERIALS, num, truckLabel } from '../lib/util.js';
import { loadBar, tchip } from './parts.js';

export function renderSites(state) {
  const d = state.draft;
  if (!d) return '';
  const plan = state.plan;
  const doneIds = new Set(state.committed?.completed.map((c) => c.pointId) ?? []);
  const truckOf = new Map();
  plan?.trucks.forEach((t) => t.planned.forEach((p) => truckOf.set(p.id, t.index)));
  const doneBy = new Map(plan?.trucks.flatMap((t) => t.completed.map((c) => [c.id, t.index])) ?? []);
  const geoSites = state.geo?.sites;
  const rows = d.points
    .map((p, i) => {
      const fill = Number(String(p.fill).replace(',', '.'));
      const urgent = fill >= 85;
      const locked = doneIds.has(p.id);
      const ro = locked ? 'readonly tabindex="-1"' : '';
      let status = '<span class="pill pill-idle">отложена</span>';
      if (doneBy.has(p.id)) status = `<span class="pill pill-done">${icon('check')} вывезено ${truckLabel(doneBy.get(p.id))}</span>`;
      else if (truckOf.has(p.id)) status = `<span class="pill pill-go">в рейсе ${truckLabel(truckOf.get(p.id))}</span>`;
      else if (plan?.deferred.some((x) => x.id === p.id && x.urgent)) status = '<span class="pill pill-risk">под риском</span>';
      return `<tr data-row class="${urgent ? 'is-urgent' : ''}${locked ? ' is-locked' : ''}">
        <td><input class="cell cell-id" data-path="points.${i}.id" value="${esc(p.id)}" maxlength="10" ${ro} aria-label="ID площадки ${i + 1}"></td>
        <td><input class="cell" data-path="points.${i}.name" value="${esc(p.name ?? '')}" placeholder="Название" ${ro} aria-label="Название площадки ${i + 1}">
          <small class="place">${icon('pin')}${esc(geoSites?.get(p.id)?.place ?? 'место назначится после пересчёта')}</small></td>
        <td><span class="mat" style="--mat:${materialColor(p.material)}"></span><select class="cell cell-sel" data-path="points.${i}.material" ${locked ? 'disabled' : ''} aria-label="Материал ${i + 1}">
          ${MATERIALS.map((m) => `<option ${m === p.material ? 'selected' : ''}>${m}</option>`).join('')}
          ${p.material && !MATERIALS.includes(p.material) ? `<option selected>${esc(p.material)}</option>` : ''}</select></td>
        <td><div class="fill-cell"><span class="fillbar${urgent ? ' urg' : ''}"><i style="width:${Math.max(0, Math.min(100, fill || 0))}%"></i><s></s></span>
          <input class="cell cell-num" data-path="points.${i}.fill" value="${esc(p.fill)}" inputmode="decimal" ${ro} aria-label="Заполнение ${i + 1}, %"><span class="unit">%</span></div></td>
        <td><input class="cell cell-num" data-path="points.${i}.mass" value="${esc(p.mass)}" inputmode="decimal" ${ro} aria-label="Масса партии ${i + 1}, кг"><span class="unit">кг</span></td>
        <td><input class="cell cell-num" data-path="points.${i}.time" value="${esc(p.time)}" inputmode="decimal" ${ro} aria-label="Время заезда ${i + 1}, мин"><span class="unit">мин</span></td>
        <td>${status}</td>
        <td>${locked ? `<span class="muted" title="Вывоз подтверждён — данные зафиксированы">${icon('lock')}</span>` : `<button class="icon-btn" data-action="remove-point" data-index="${i}" title="Убрать площадку">${icon('trash')}</button>`}</td>
      </tr>`;
    })
    .join('');
  return `
  <section class="page page-data">
    <header class="page-head">
      <div><h1>Площадки</h1><p class="sub">Сводка по контейнерам смены · срочная — заполнение от 85 % включительно</p></div>
      <div class="head-actions">${dataActions()}</div>
    </header>
    <div class="card">
      <table class="grid-table">
        <thead><tr><th>ID</th><th>Площадка</th><th>Материал</th><th>Заполнение</th><th>Партия</th><th>Заезд с возвратом</th><th>В плане</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="table-foot">
        <button class="btn btn-ghost" data-action="add-point">${icon('plus')} Добавить площадку</button>
        <span class="muted">Поля подсвечиваются при ошибке; Enter — пересчитать. Подтверждённые вывозы зафиксированы ${icon('lock')}.</span>
      </div>
    </div>
    ${sourceNote(state)}
  </section>`;
}

export function renderFleet(state) {
  const d = state.draft;
  if (!d) return '';
  const plan = state.plan;
  const cards = d.trucks
    .map((t, i) => {
      const pt = plan?.trucks[i];
      const field = (key, label, unit, stepv) => `<div class="field big-field">
          <label for="f-${i}-${key}">${label}</label>
          <div class="stepper">
            <button data-action="step" data-step-path="trucks.${i}.${key}" data-delta="${-stepv}" aria-label="Уменьшить" tabindex="-1">${icon('minus')}</button>
            <input id="f-${i}-${key}" data-path="trucks.${i}.${key}" value="${esc(String(t[key]).replace('.', ','))}" inputmode="decimal">
            <span class="unit">${unit}</span>
            <button data-action="step" data-step-path="trucks.${i}.${key}" data-delta="${stepv}" aria-label="Увеличить" tabindex="-1">${icon('plus')}</button>
          </div>
        </div>`;
      return `<article class="card truck-card">
        <div class="truck-top">${tchip(i, 'style="font-size:18px;padding:7px 12px"')}<div><h2>${esc(t.name || truckLabel(i))}</h2><small>ID ${esc(t.id)}</small></div>
          ${pt?.locked ? '<span class="pill pill-bad">превышение</span>' : '<span class="pill pill-go">на линии</span>'}</div>
        <div class="truck-fields">${field('massLimit', 'Грузоподъёмность на смену', 'кг', 5)}${field('timeLimit', 'Время на смену', 'мин', 5)}</div>
        ${pt ? `<div class="truck-load">${loadBar('mass', pt)}${loadBar('time', pt)}</div>` : ''}
      </article>`;
    })
    .join('');
  return `
  <section class="page page-data">
    <header class="page-head">
      <div><h1>Автопарк</h1><p class="sub">Лимиты машин на смену · лимит ниже уже вывезенного — превышение</p></div>
      <div class="head-actions">
        <div class="seg seg-lg">
          <button class="${d.trucks.length === 1 ? 'is-on' : ''}" data-action="fleet" data-count="1">1 машина</button>
          <button class="${d.trucks.length === 2 ? 'is-on' : ''}" data-action="fleet" data-count="2">2 машины</button>
        </div>
        ${dataActions()}
      </div>
    </header>
    <div class="fleet-grid">${cards}</div>
    ${sourceNote(state)}
  </section>`;
}

function dataActions() {
  return `<button class="btn btn-ghost btn-sm" data-action="import" title="Загрузить смену из JSON или CSV">${icon('upload')} Импорт</button>
    <button class="btn btn-ghost btn-sm" data-action="export" title="Выгрузить смену, план и журнал">${icon('download')} Экспорт</button>
    <button class="btn btn-ghost btn-sm" data-action="reset" title="Вернуть исходные данные смены">${icon('reset')} Сброс</button>`;
}

function sourceNote(state) {
  const c = state.committed;
  if (!c) return '';
  return `<p class="source">${icon('info')} ${esc(state.draft?.source || c.name)} · план рассчитан по данным: ${c.trucks
    .map((t, i) => `${truckLabel(i)} ${num(t.massLimit)} кг / ${num(t.timeLimit)} мин`)
    .join(' · ')}, ${c.points.length} площадок.</p>`;
}
