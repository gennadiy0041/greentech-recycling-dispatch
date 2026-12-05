// Каркас приложения: шапка с разделами, выбор смены, панель непересчитанных изменений.

import { esc, icon, logoMark, plural, truckLabel, clock } from '../lib/util.js';

const NAV = [
  ['shift', 'Смена'],
  ['routes', 'Маршруты'],
  ['sites', 'Площадки'],
  ['fleet', 'Автопарк'],
  ['reports', 'Отчёты'],
];

export function renderShell(state, page) {
  const groups = {};
  for (const p of state.presets) (groups[p.group] ??= []).push(p);
  const options = Object.entries(groups)
    .map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((p) => `<option value="${esc(p.key)}" ${p.key === state.presetKey ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</optgroup>`)
    .join('');
  const driverId = state.plan?.trucks[state.driverTruck]?.id ?? 'M1';
  return `
    <header class="topbar">
      <a class="logo" href="#/" data-go="landing" aria-label="ОБХОД — на главную">${logoMark(26)}<span>ОБХОД</span></a>
      <nav class="nav" aria-label="Разделы">
        ${NAV.map(([key, label]) => `<a href="#/${key}" data-go="${key}" class="${state.route === key ? 'is-on' : ''}" ${state.route === key ? 'aria-current="page"' : ''}>${label}</a>`).join('')}
      </nav>
      <div class="top-right">
        ${calcStat(state)}
        <span class="live"><i></i><span>Смена в эфире</span></span>
        <label class="preset" title="Смена: контрольные смены задания и свои примеры">
          ${icon('calendar')}
          <select id="preset" aria-label="Открыть смену">${state.customTitle ? `<option selected>${esc(state.customTitle)}</option>` : state.presetKey ? '' : '<option selected>Своя смена</option>'}${state.customTitle ? options.replace(' selected', '') : options}</select>
        </label>
        <button type="button" class="zal-btn" data-zal="toggle" title="Режим «Зал»: зрители по QR-коду отмечают заполнение площадок с телефонов, план пересчитывается на экране"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg><span>Зал</span></button>
        <a href="#/driver/${esc(driverId)}" data-go="driver" data-arg="/${esc(driverId)}" class="driver-link${state.route === 'driver' ? ' is-on' : ''}">${icon('phone')}<span>Водитель</span></a>
        <span class="avatar" title="Диспетчер смены">ДС</span>
      </div>
    </header>
    <main class="main">${page}</main>
    ${state.route === 'driver' || state.route === 'landing' ? '' : renderCommitBar(state)}`;
}

function calcStat(state) {
  const p = state.plan;
  if (!p) return '';
  const v = state.verification;
  const ms = Math.max(0.01, p.stats.elapsedMs);
  return `<span class="calc-stat" title="Время точного расчёта и проверка независимым перебором">расчёт <b>${ms < 1 ? ms.toFixed(2) : ms.toFixed(1)} мс</b>${v?.ok ? ` · перебор <b>${v.enumerated.toLocaleString('ru-RU')}</b> ✓` : ''}</span>`;
}

/** «Строка 4 (D)» или «М2» — без названия поля: само сообщение уже его называет. */
export function rowName(path, state) {
  const [kind, index] = path.split('.');
  if (kind === 'trucks' && index !== undefined) return truckLabel(Number(index));
  if (kind === 'points' && index !== undefined) {
    const p = state.draft.points[Number(index)];
    return `Строка ${Number(index) + 1}${p?.id ? ` (${p.id})` : ''}`;
  }
  return path === 'points' ? 'Площадки' : 'Автопарк';
}

function fieldName(path, state) {
  if (path === 'points') return 'Площадки';
  if (path === 'trucks') return 'Автопарк';
  const [kind, index, field] = path.split('.');
  if (kind === 'trucks') return `${truckLabel(Number(index))} · ${field === 'massLimit' ? 'грузоподъёмность' : 'время'}`;
  if (kind === 'points') {
    const p = state.draft.points[Number(index)];
    const names = { id: 'ID', fill: 'заполнение', mass: 'масса', time: 'время заезда', name: 'название', material: 'материал' };
    return `Строка ${Number(index) + 1}${p?.id ? ` (${p.id})` : ''} · ${names[field] ?? field}`;
  }
  return path;
}

export function renderCommitBar(state) {
  // Вариант открыт, а диспетчер ушёл с «Смены»: напоминаем, что изменения ещё не применены.
  if (state.whatIf && state.route !== 'shift' && !state.errors.length) {
    return `<div class="commit" id="commit-bar" role="status">
      <div class="commit-in">
        <div class="commit-text">${icon('map')}<div><b>Открыт вариант, ещё не применён:</b> ${esc(state.whatIf.title)}. Отметки вывоза — после решения.</div></div>
        <div class="commit-actions">
          <button class="btn btn-ghost" data-go="shift">Открыть на карте</button>
          <button class="btn btn-ghost" data-action="whatif-revert">Вернуться</button>
          <button class="btn btn-dark" data-action="whatif-apply">Применить</button>
        </div>
      </div>
    </div>`;
  }
  if (state.errors.length) {
    const n = state.errors.length;
    return `<div class="commit is-error" id="commit-bar" role="status">
      <div class="commit-in">
        <div class="commit-text">${icon('alert')}<div><b>${n} ${plural(n, 'ошибка', 'ошибки', 'ошибок')} ввода.</b> На карте и в рейсах — последний корректный план${state.lastCalcAt ? `, рассчитан в ${clock(state.lastCalcAt)}` : ''}.
          <div class="commit-errors">${state.errors
            .slice(0, 4)
            .map((e) => `<button data-action="focus" data-target="${esc(e.path)}"><b>${esc(rowName(e.path, state))}</b> ${esc(e.message)}</button>`)
            .join('')}${n > 4 ? `<button data-action="focus" data-target="${esc(state.errors[4].path)}">ещё ${n - 4}…</button>` : ''}</div></div></div>
        <button class="btn btn-dark" disabled>Пересчитать <kbd>Enter</kbd></button>
      </div>
    </div>`;
  }
  if (state.dirty && !state.whatIf) {
    const list = state.pendingChanges.slice(0, 2).map(esc).join(' · ');
    return `<div class="commit" id="commit-bar" role="status">
      <div class="commit-in">
        <div class="commit-text">${icon('edit')}<div><b>Данные смены изменены.</b> ${list}${state.pendingChanges.length > 2 ? ` и ещё ${state.pendingChanges.length - 2}` : ''}</div></div>
        <div class="commit-actions">
          <button class="btn btn-ghost" data-action="whatif">${icon('map')} Сравнить с текущим планом</button>
          <button class="btn btn-dark" data-action="recalc">Пересчитать <kbd>Enter</kbd></button>
        </div>
      </div>
    </div>`;
  }
  return '<div id="commit-bar" hidden></div>';
}
