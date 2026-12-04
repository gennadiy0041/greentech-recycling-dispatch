// Вид «Водитель»: одна машина на экране телефона, крупная кнопка «Заезд выполнен».
// Отметка вызывает то же действие, что и в диспетчерской (app.js → complete → markCompleted),
// поэтому груз фиксируется один раз, а план пересчитывается по остатку.
// Ссылка на машину: …/#driver/M1 или …/#driver/M2.
// Перед отметкой водитель может сфотографировать бак и одним касанием отметить заполнение:
// фото уходит в запись заезда и в журнал площадки (web/lib/photos.js).

import { PHOTO_LEVELS, photoLevel } from '../../src/core/photos.js';
import { esc, icon, num, plural, time, truckLabel, truckVar } from '../lib/dom.js';

/** Блок фото в карточке заезда: кнопка камеры или снимок с выбором заполнения. */
function photoBlock(p, pending, disabled) {
  const input = (label, cls) => `<label class="${cls}${disabled ? ' is-disabled' : ''}">${label}
      <input type="file" accept="image/*" capture="environment" data-photo-input="${esc(p.id)}" ${disabled ? 'disabled' : ''} hidden>
    </label>`;
  if (!pending) {
    return `<div class="drv-photo">${input(`${icon('camera')} Сфотографировать бак`, 'drv-photo-btn')}
      <button class="drv-photo-sample" data-action="photo-sample" data-point="${esc(p.id)}" ${disabled ? 'disabled' : ''}>Нет камеры под рукой? Взять пример фото</button></div>`;
  }
  const levels = PHOTO_LEVELS.map(
    (l) => `<button class="drv-level lv-${l.key}${pending.level === l.key ? ' is-on' : ''}" data-action="photo-level" data-point="${esc(p.id)}" data-level="${l.key}" aria-pressed="${pending.level === l.key}" ${disabled ? 'disabled' : ''}>${esc(l.label)}</button>`,
  ).join('');
  return `<div class="drv-photo has-photo${pending.level ? '' : ' needs-level'}">
      <button class="drv-photo-img" data-action="photo-open" data-photo-id="${esc(pending.id)}" aria-label="Открыть фото бака ${esc(p.id)}"><img data-photo="${esc(pending.id)}" alt="Фото бака ${esc(p.id)}"></button>
      <div class="drv-photo-side">
        <small>${pending.level ? 'Заполнение на фото' : 'Насколько полон бак на фото?'}</small>
        <div class="drv-levels">${levels}</div>
        ${input('Переснять', 'drv-photo-retake')}
      </div>
    </div>`;
}

/** Миниатюра фото у выполненного заезда. */
export function photoChip(photo, pointId) {
  const level = photoLevel(photo?.level);
  if (!photo || !level) return '';
  return `<button class="photo-chip lv-${level.key}" data-action="photo-open" data-photo-id="${esc(photo.id)}" title="Фото бака ${esc(pointId)} при вывозе — открыть">
      <img data-photo="${esc(photo.id)}" alt="">${icon('camera')}<span>${esc(level.label.toLowerCase())}</span></button>`;
}

export function renderDriver(state) {
  const plan = state.plan;
  if (!plan) return '<div class="page-inner"><p class="muted">Загрузите смену в диспетчерской.</p></div>';
  const index = Math.min(state.driverTruck ?? 0, plan.trucks.length - 1);
  const t = plan.trucks[index];
  const stale = state.dirty || state.errors.length > 0;
  const tabs = plan.trucks
    .map(
      (tr, i) => `<button class="drv-tab${i === index ? ' is-on' : ''}" style="--truck:${truckVar(i)}" data-action="driver-truck" data-index="${i}" aria-pressed="${i === index}">
        <span class="truck-badge">${truckLabel(i)}</span>
        <span class="drv-tab-text"><b>${esc(tr.name)}</b><small>${tr.planned.length} ${plural(tr.planned.length, 'заезд', 'заезда', 'заездов')} в плане</small></span>
      </button>`,
    )
    .join('');
  const next = t.planned[0];
  const stops = t.planned
    .map(
      (p, i) => `<li class="drv-stop${p.urgent ? ' is-urgent' : ''}${i === 0 ? ' is-next' : ''}" data-point="${esc(p.id)}">
        <div class="drv-stop-head">
          <span class="drv-id">${esc(p.id)}</span>
          <div class="drv-name"><b>${esc(p.name || 'Точка ' + p.id)}</b>
            <small>${esc(p.material || '')} · ${num(p.fill)} %${p.urgent ? ' · <span class="urg">срочная</span>' : ''}</small></div>
        </div>
        <div class="drv-figs"><span><b>${num(p.mass)}</b> кг</span><span><b>${num(p.time)}</b> мин с возвратом</span></div>
        ${photoBlock(p, state.pendingPhotos?.[p.id], stale || t.locked)}
        <button class="drv-done" data-action="complete" data-point="${esc(p.id)}" data-truck="${esc(t.id)}" ${stale || t.locked ? 'disabled' : ''}>
          ${icon('check')} Заезд ${esc(p.id)} выполнен
        </button>
      </li>`,
    )
    .join('');
  const done = t.completed
    .map(
      (c) => `<li class="drv-done-item" data-point="${esc(c.id)}">
        <span class="drv-id small">${icon('check')}${esc(c.id)}</span>
        <span>${esc(c.name || '')} · ${num(c.mass)} кг · ${num(c.time)} мин${c.at ? ` · в ${time(c.at)}` : ''}</span>
        ${photoChip(c.photo, c.id)}
        <button class="done-btn undo" data-action="undo" data-point="${esc(c.id)}" ${stale ? 'disabled' : ''}>${icon('undo')} Отменить</button>
      </li>`,
    )
    .join('');
  const warn = stale
    ? `<div class="drv-warn">${icon('alert')} Диспетчер меняет данные смены — отметки временно недоступны. Показан последний корректный план.</div>`
    : t.locked
      ? `<div class="drv-warn">${icon('lock')} Лимит машины ниже уже выполненного: превышение ${[t.overflowMass > 0 ? `${num(t.overflowMass)} кг` : '', t.overflowTime > 0 ? `${num(t.overflowTime)} мин` : ''].filter(Boolean).join(' и ')}. Новых заездов нет.</div>`
      : '';
  return `
    <div class="driver" style="--truck:${truckVar(index)}">
      <div class="drv-tabs">${tabs}</div>
      ${warn}
      <div class="drv-summary">
        <div><small>Груз</small><b>${num(t.usedMass)}</b> / ${num(t.massLimit)} кг<em>остаток ${num(t.remainingMass)} кг</em></div>
        <div><small>Время</small><b>${num(t.usedTime)}</b> / ${num(t.timeLimit)} мин<em>остаток ${num(t.remainingTime)} мин</em></div>
      </div>
      <h2 class="drv-h">${next ? `Следующий заезд — ${esc(next.id)}` : t.completed.length ? 'Все заезды рейса выполнены' : 'Заездов в плане нет'}</h2>
      ${stops ? `<ol class="drv-stops">${stops}</ol>` : ''}
      ${done ? `<h3 class="drv-h small">Выполнено</h3><ul class="drv-done-list">${done}</ul>` : ''}
      <p class="muted small drv-foot">Отметка фиксирует машину, точку, груз и время; повторное нажатие или обновление страницы груз не удваивает.
        Фото бака необязательно: с ним диспетчер видит, как заполнена площадка к приезду, и подставляет это в следующую смену. Снимки хранятся только в этом браузере.
        Ссылка для водителя: <code>#driver/${esc(t.id)}</code>. Отметки сохраняются в этом браузере и сразу видны во вкладке диспетчерской.</p>
    </div>`;
}
