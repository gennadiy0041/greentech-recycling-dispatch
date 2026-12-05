// «Водитель» — задание на телефоне: следующая площадка крупно, одна кнопка «Подтвердить вывоз».
// Кнопка вызывает то же действие, что и диспетчерская, поэтому груз фиксируется один раз,
// а план пересчитывается по остатку. Ссылка на машину: #/driver/M1 или #/driver/M2.

import { clock, esc, hhmm, icon, logoMark, num, plural, truckLabel } from '../lib/util.js';

export function renderDriver(state) {
  const plan = state.plan;
  if (!plan) return '';
  const ti = Math.min(state.driverTruck, plan.trucks.length - 1);
  const t = plan.trucks[ti];
  const stale = state.dirty;
  const next = t.planned[0];
  const startMin = t.completed.reduce((s, c) => s + c.time, 0);
  const total = t.planned.length + t.completed.length;
  const site = next ? state.geo?.sites.get(next.id) : null;
  return `
  <section class="page page-driver">
    <div class="phone">
      <header class="ph-top">${logoMark(20)}<span class="ph-brand">ОБХОД</span><span class="ph-sep"></span><span>Задание водителя</span><b>Рейс ${truckLabel(ti)}</b></header>
      ${plan.trucks.length > 1 ? `<div class="ph-trucks">${plan.trucks.map((x) => `<button class="${x.index === ti ? 'is-on' : ''}" data-action="driver-truck" data-index="${x.index}">${truckLabel(x.index)} · ${x.planned.length} в плане</button>`).join('')}</div>` : ''}
      <div class="ph-card">
        ${
          t.locked
            ? `<div class="ph-empty bad">${icon('lock')}<b>Новые заезды запрещены</b><span>Лимит машины ниже уже вывезенного — свяжитесь с диспетчером.</span></div>`
            : next
              ? `<p class="ph-label">Следующая площадка</p>
          <h1 class="ph-name">${esc(next.name || 'Площадка ' + next.id)}</h1>
          <p class="ph-meta">${esc(next.id)} · ${esc(site?.place ?? '')}</p>
          <div class="ph-row">
            <div class="ph-figs"><span>По плану<b>${hhmm(startMin)}–${hhmm(startMin + next.time)}</b></span><span>Груз<b>${num(next.mass)} кг</b></span><span>Материал<b>${esc(next.material || '—')}</b></span></div>
            <div class="ph-gauge">
              <div class="ph-gauge-head"><span>Заполнение${next.urgent ? ' · <em class="risk-text">срочная</em>' : ''}</span><b class="${next.urgent ? 'urg' : ''}">${num(next.fill)} %</b></div>
              <div class="ph-gauge-track${next.urgent ? ' urg' : ''}"><i style="width:${Math.max(0, Math.min(100, next.fill))}%"></i><s title="порог срочности 85 %"></s></div>
            </div>
          </div>
          <button class="ph-done" data-action="complete" data-point="${esc(next.id)}" data-truck="${esc(t.id)}" ${stale ? 'disabled' : ''}>${icon('check')} Подтвердить вывоз</button>
          <button class="ph-problem" data-action="problem-open">Сообщить о проблеме</button>
          ${stale ? '<p class="ph-warn">Диспетчер меняет данные смены — подождите пересчёта.</p>' : ''}`
              : `<div class="ph-empty">${icon('check')}<b>Рейс завершён</b><span>Все площадки рейса вывезены. Возвращайтесь на базу.</span></div>`
        }
      </div>
      <div class="ph-progress"><span>Вывезено ${t.completed.length} из ${total} ${plural(total, 'площадки', 'площадок', 'площадок')}</span><div class="hbar"><i data-w="${total ? Math.round((t.completed.length / total) * 100) : 0}%"></i></div></div>
      ${
        t.planned.length > 1
          ? `<h3 class="ph-h">Дальше по рейсу</h3><ol class="ph-list">${t.planned
              .slice(1)
              .map((p) => `<li><span class="ph-id">${esc(p.id)}</span><div><b>${esc(p.name || '')}</b><small>${num(p.mass)} кг · ${num(p.time)} мин${p.urgent ? ' · срочная' : ''}</small></div></li>`)
              .join('')}</ol>`
          : ''
      }
      ${
        t.completed.length
          ? `<h3 class="ph-h">Вывезено</h3><ul class="ph-list ph-done-list">${t.completed
              .map((c) => `<li><span class="ph-id ok">${icon('check')}</span><div><b>${esc(c.id)} · ${esc(c.name || '')}</b><small>${num(c.mass)} кг · ${num(c.time)} мин${c.at ? ` · отмечено ${clock(c.at)}` : ''}</small></div>
                <button class="ph-undo" data-action="undo" data-point="${esc(c.id)}" ${stale ? 'disabled' : ''}>${icon('undo')} Отменить</button></li>`)
              .join('')}</ul>`
          : ''
      }
      <p class="ph-foot">Повторное нажатие или обновление страницы груз не удваивает. Отметка сразу видна диспетчеру во вкладке «Смена».</p>
      ${state.problemOpen ? problemSheet(next, ti) : ''}
    </div>
  </section>`;
}

function problemSheet(next, ti) {
  const opt = (kind, label, ic) => `<button data-action="problem" data-kind="${kind}" data-truck="${ti}" data-point="${esc(next?.id ?? '')}">${icon(ic)} ${label}</button>`;
  return `<div class="sheet-back" data-action="problem-close"></div>
    <div class="sheet" role="dialog" aria-label="Сообщить о проблеме">
      <b>Что случилось${next ? ` на площадке ${esc(next.id)}` : ''}?</b>
      ${opt('access', 'Нет доступа к площадке', 'lock')}
      ${opt('overfull', 'Бак переполнен сильнее, чем в сводке', 'alert')}
      ${opt('delay', 'Машина задерживается', 'clock')}
      <button class="sheet-cancel" data-action="problem-close">Отмена</button>
    </div>`;
}
