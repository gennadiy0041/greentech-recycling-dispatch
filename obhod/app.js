// «ОБХОД» — новый интерфейс диспетчерской вывоза вторсырья.
// Расчёт — общее ядро src/core (тот же код проверяют 40 тестов и эксперимент), поэтому
// все контрольные числа кейса совпадают с рабочей версией в корне репозитория.

import { parseNumber, validateShift } from '../src/core/model.js';
import { planShift } from '../src/core/planner.js';
import { decisionFunnel, whyNotMoreUrgent } from '../src/core/explain.js';
import { conditionsOf, diffPlans, isCompleted, markCompleted, undoCompleted, updateCompleted } from '../src/core/session.js';
import { bruteForce } from '../experiments/bruteforce.js';
import { buildControlRuns } from '../src/checks/control-runs.js';
import { MapView } from './lib/map.js';
import { placeSites, DEFAULT_CAMPUS } from './lib/campus.js';
import { esc, icon, num, truckLabel } from './lib/util.js';
import { renderShell, renderCommitBar } from './views/shell.js';
import { renderLanding } from './views/landing.js';
import { renderShift } from './views/shift.js';
import { renderRoutes } from './views/routes.js';
import { renderSites, renderFleet } from './views/data.js';
import { renderReports } from './views/reports.js';
import { renderDriver } from './views/driver.js';

const STORAGE_KEY = 'obhod/v1';
const VERIFY_LIMIT = 200000;
const ROOT = '../';

export const state = {
  route: 'landing',
  presets: [],
  presetKey: null,
  campus: DEFAULT_CAMPUS,
  draft: null,
  committed: null,
  plan: null,
  prevPlan: null,
  explain: null,
  verification: null,
  errors: [],
  errorPaths: new Set(),
  changedPaths: new Set(),
  pendingChanges: [],
  dirty: false,
  log: [],
  lastCalcAt: null,
  lastDiff: null,
  showDelta: false,
  whatIf: null,
  editFact: null,
  breakdown: null,
  driverTruck: 0,
  routeTruck: 0,
  selected: null,
  fixTruck: {},
  problems: [],
  checks: null,
  compare: null,
  geo: null,
  mapBase: (() => {
    try {
      return localStorage.getItem('obhod/base') || 'sat';
    } catch {
      return 'sat';
    }
  })(),
};

const $app = document.getElementById('app');
const clone = (x) => JSON.parse(JSON.stringify(x));
const parseNum = (v) => Number(String(v ?? '').trim().replace(',', '.'));
const mapView = new MapView({ onSelect: (id) => select(id) });

/* --------------------------------------------------------------- данные */

async function loadPresets() {
  const index = await fetch(`${ROOT}data/presets/index.json`).then((r) => r.json());
  state.presets = await Promise.all(index.presets.map(async (p) => ({ ...p, data: await fetch(ROOT + p.file).then((r) => r.json()) })));
  state.checks = buildControlRuns(Object.fromEntries(state.presets.map((p) => [p.key, p.data])));
  fetch(`${ROOT}experiments/results/results.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      state.compare = data;
      if (state.route === 'reports') render();
    })
    .catch(() => {});
  return index.default;
}

function loadPreset(key, { reason = 'Загрузка смены', silent = false } = {}) {
  const preset = state.presets.find((p) => p.key === key);
  if (!preset) return;
  document.activeElement?.blur?.();
  state.presetKey = key;
  state.customTitle = null;
  const data = clone(preset.data);
  data.completed ??= [];
  state.draft = data;
  state.committed = null;
  state.plan = null;
  state.prevPlan = null;
  state.log = [];
  state.problems = [];
  state.selected = null;
  state.fixTruck = {};
  recalc(reason, { kind: 'load' });
  if (!silent) toast(`Открыта смена: ${preset.title}`);
}

/* --------------------------------------------------------------- расчёт */

function recalc(title = 'Пересчёт плана', { kind = 'calc' } = {}) {
  const checked = validateShift(state.draft);
  state.errors = checked.errors;
  state.errorPaths = new Set(checked.errors.map((e) => e.path));
  if (!checked.ok) {
    refreshInputState();
    toast(`Расчёт не выполнен: ${checked.errors.length} ${checked.errors.length === 1 ? 'ошибка' : 'ошибки'} ввода. На экране — последний корректный план.`, 'error');
    document.querySelector(`input[data-path="${CSS.escape(checked.errors[0].path)}"], select[data-path="${CSS.escape(checked.errors[0].path)}"]`)?.focus();
    return false;
  }
  const prevShift = state.committed;
  const changes = prevShift ? describeChanges(prevShift, checked.shift) : [];
  commit(checked.shift);
  state.showDelta = Boolean(state.prevPlan) && kind !== 'load';
  const diff = diffPlans(state.prevPlan, state.plan);
  state.lastDiff = kind === 'load' ? null : diff;
  const noChanges = kind === 'calc' && prevShift && changes.length === 0;
  pushLog({
    kind: state.plan.trucks.some((t) => t.locked) ? 'warn' : kind === 'load' ? 'calc' : kind,
    title:
      kind === 'load'
        ? `${title}: ${checked.shift.name}`
        : noChanges
          ? 'Повторный расчёт без изменений'
          : title === 'Пересчёт плана' && changes.length
            ? `Пересчёт: ${lowerFirst(changes[0].text)}${changes.length > 1 ? ` и ещё ${changes.length - 1}` : ''}`
            : title,
    changes,
    diff: kind === 'load' ? null : diff,
  });
  state.dirty = false;
  state.changedPaths = new Set();
  state.pendingChanges = [];
  state.draft = toDraft(checked.shift, state.draft);
  persist();
  render();
  document.dispatchEvent(new CustomEvent('obhod:recalc', { detail: { kind } }));
  return true;
}

function commit(shift) {
  state.committed = shift;
  state.prevPlan = state.plan;
  state.plan = planShift(shift, { algorithm: 'C' });
  state.explain = { funnel: decisionFunnel(shift, state.plan), more: whyNotMoreUrgent(shift, state.plan) };
  state.verification = verify(shift, state.plan);
  state.lastCalcAt = new Date().toISOString();
  state.whatIf = null;
  state.editFact = null;
  state.geo = placeSites(shift.points, state.campus);
}

const lowerFirst = (text) => (/^[А-ЯЁ][а-яё]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

function verify(shift, plan) {
  const k = shift.trucks.length;
  if ((k + 1) ** plan.stats.freePoints > VERIFY_LIMIT) return null;
  const ref = bruteForce(shift);
  return {
    ok: ref.urgent === plan.totals.urgent && ref.mass === plan.totals.mass && ref.time === plan.totals.time,
    enumerated: ref.enumerated,
    feasible: ref.feasibleCount,
    optimal: ref.optimalCount,
  };
}

function toDraft(shift, prev) {
  return {
    name: shift.name,
    source: prev?.source ?? shift.source ?? '',
    trucks: shift.trucks.map((t) => ({ ...t })),
    points: shift.points.map((p) => ({ ...p })),
    completed: shift.completed.map((c) => ({ ...c })),
  };
}

/* --------------------------------------------------------------- журнал */

function pushLog({ kind, title, changes = [], diff = null }) {
  const plan = state.plan;
  state.log.push({
    at: new Date().toISOString(),
    kind,
    title,
    changes,
    diff,
    conditions: conditionsOf(state.committed),
    result: {
      urgent: plan.totals.urgent,
      mass: plan.totals.mass,
      time: plan.totals.time,
      trucks: plan.trucks.map((t) => ({ id: t.id, done: t.completed.map((c) => c.id), planned: t.planned.map((p) => p.id) })),
    },
  });
  if (state.log.length > 80) state.log.shift();
}

function describeChanges(prev, next) {
  const out = [];
  const tName = (id) => {
    const i = next.trucks.findIndex((t) => t.id === id);
    return truckLabel(i >= 0 ? i : prev.trucks.findIndex((t) => t.id === id));
  };
  for (const t of next.trucks) {
    const p = prev.trucks.find((x) => x.id === t.id);
    if (!p) {
      out.push({ text: `В парк добавлена ${tName(t.id)}: ${num(t.massLimit)} кг / ${num(t.timeLimit)} мин`, truck: t.id });
      continue;
    }
    if (p.massLimit !== t.massLimit) out.push({ text: `Лимит массы ${tName(t.id)}: ${num(p.massLimit)} → ${num(t.massLimit)} кг`, truck: t.id });
    if (p.timeLimit !== t.timeLimit) out.push({ text: `Лимит времени ${tName(t.id)}: ${num(p.timeLimit)} → ${num(t.timeLimit)} мин`, truck: t.id });
  }
  for (const p of prev.trucks) if (!next.trucks.some((t) => t.id === p.id)) out.push({ text: `Из парка убрана ${tName(p.id)}`, truck: p.id });
  const fields = [
    ['fill', 'заполнение', ' %'],
    ['mass', 'партия', ' кг'],
    ['time', 'заезд', ' мин'],
  ];
  for (const pt of next.points) {
    const old = prev.points.find((x) => x.id === pt.id);
    if (!old) {
      out.push({ text: `Добавлена площадка ${pt.id}`, point: pt.id });
      continue;
    }
    for (const [f, label, unit] of fields) if (old[f] !== pt[f]) out.push({ text: `${pt.id}: ${label} ${num(old[f])} → ${num(pt[f])}${unit}`, point: pt.id });
    if (old.name !== pt.name || old.material !== pt.material) out.push({ text: `${pt.id}: описание изменено`, point: pt.id });
  }
  for (const old of prev.points) if (!next.points.some((x) => x.id === old.id)) out.push({ text: `Удалена площадка ${old.id}`, point: old.id });
  return out;
}

/* --------------------------------------------------------------- ввод */

function setByPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) cur = cur[parts[i]];
  cur[parts.at(-1)] = value;
}

function onInput(target) {
  setByPath(state.draft, target.dataset.path, target.value);
  if (target.dataset.path.endsWith('.fill')) {
    const row = target.closest('[data-row]');
    const fill = parseNum(target.value);
    row?.classList.toggle('is-urgent', fill >= 85);
    const bar = row?.querySelector('.fillbar i');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, fill || 0))}%`;
  }
  refreshInputState();
}

function refreshInputState() {
  const checked = validateShift(state.draft);
  state.errors = checked.errors;
  state.errorPaths = new Set(checked.errors.map((e) => e.path));
  state.changedPaths = changedPaths();
  state.pendingChanges = checked.ok && state.committed ? describeChanges(state.committed, checked.shift).map((c) => c.text) : [];
  state.dirty = !checked.ok || state.changedPaths.size > 0 || state.pendingChanges.length > 0;
  document.querySelectorAll('input[data-path], select[data-path]').forEach((el) => {
    const p = el.dataset.path;
    const wrap = el.closest('.field') ?? el;
    wrap.classList.toggle('is-error', state.errorPaths.has(p));
    wrap.classList.toggle('is-changed', state.changedPaths.has(p));
    const err = state.errors.find((e) => e.path === p);
    if (err) el.setAttribute('title', err.message);
    else el.removeAttribute('title');
  });
  const bar = document.getElementById('commit-bar');
  if (bar) {
    const html = renderCommitBar(state);
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const next = tmp.firstElementChild;
    // Тот же вид панели — меняем только содержимое, чтобы она не «прыгала» на каждом символе.
    if (next && bar.className === next.className && !bar.hidden && !next.hidden) bar.innerHTML = next.innerHTML;
    else bar.replaceWith(next);
  }
}

function changedPaths() {
  const out = new Set();
  const c = state.committed;
  if (!c) return out;
  state.draft.trucks.forEach((t, i) => {
    const o = c.trucks[i];
    for (const f of ['massLimit', 'timeLimit']) if (!o || parseNum(t[f]) !== o[f]) out.add(`trucks.${i}.${f}`);
  });
  state.draft.points.forEach((p, i) => {
    const o = c.points[i];
    for (const f of ['id', 'name', 'material']) if (!o || String(p[f] ?? '').trim() !== o[f]) out.add(`points.${i}.${f}`);
    for (const f of ['fill', 'mass', 'time']) if (!o || parseNum(p[f]) !== o[f]) out.add(`points.${i}.${f}`);
  });
  if (state.draft.trucks.length !== c.trucks.length) out.add('trucks');
  if (state.draft.points.length !== c.points.length) out.add('points');
  return out;
}

function step(path, delta) {
  const cur = parseNum(path.split('.').reduce((o, k) => o?.[k], state.draft));
  const next = Math.max(0, Math.round(((Number.isFinite(cur) ? cur : 0) + delta) * 100) / 100);
  setByPath(state.draft, path, String(next));
  const input = document.querySelector(`input[data-path="${CSS.escape(path)}"]`);
  if (input) input.value = String(next).replace('.', ',');
  refreshInputState();
}

/* --------------------------------------------------------------- заезды */

function complete(pointId, truckId) {
  if (state.dirty) {
    toast('Сначала пересчитайте план с новыми данными, затем отмечайте заезды.', 'error');
    return;
  }
  if (isCompleted(state.committed, pointId)) {
    toast(`${pointId} уже отмечена — груз учтён один раз.`);
    return;
  }
  const planned = state.plan?.trucks.find((t) => t.id === truckId)?.planned.some((p) => p.id === pointId);
  if (!planned) {
    toast(`${pointId} не входит в текущий рейс этой машины — план уже изменился.`, 'error');
    render();
    return;
  }
  const shift = markCompleted(state.committed, pointId, truckId, new Date().toISOString());
  state.draft.completed = shift.completed.map((c) => ({ ...c }));
  const ti = shift.trucks.findIndex((t) => t.id === truckId);
  afterHistory(`Вывоз ${pointId} подтверждён · ${truckLabel(ti)}`, 'done', shift);
  toast(`${pointId}: вывоз подтверждён (${truckLabel(ti)}). Груз и время зафиксированы, план пересчитан по остатку.`);
}

function undo(pointId) {
  if (state.dirty) {
    toast('Сначала пересчитайте план с новыми данными.', 'error');
    return;
  }
  const shift = undoCompleted(state.committed, pointId);
  state.draft.completed = shift.completed.map((c) => ({ ...c }));
  afterHistory(`Отметка ${pointId} отменена`, 'undo', shift);
}

// История смены меняется только от действующей смены: несохранённые правки других экранов сюда не попадают.
function afterHistory(title, kind, shift) {
  const checked = validateShift(shift);
  if (!checked.ok) return false;
  commit(checked.shift);
  state.draft = toDraft(checked.shift, state.draft);
  state.showDelta = true;
  state.lastDiff = diffPlans(state.prevPlan, state.plan);
  pushLog({ kind, title, diff: state.lastDiff });
  persist();
  render();
}

function saveFact(pointId) {
  if (state.dirty) {
    toast('Сначала пересчитайте план с новыми данными, затем записывайте факт.', 'error');
    return;
  }
  const massEl = document.querySelector(`[data-fact="${CSS.escape(pointId)}:mass"]`);
  const timeEl = document.querySelector(`[data-fact="${CSS.escape(pointId)}:time"]`);
  const mass = parseNumber(massEl?.value);
  const time = parseNumber(timeEl?.value);
  const bad = [];
  if (!(mass > 0)) bad.push('масса — число больше 0 кг');
  if (!(time > 0)) bad.push('время — число больше 0 мин');
  massEl?.classList.toggle('is-error', !(mass > 0));
  timeEl?.classList.toggle('is-error', !(time > 0));
  if (bad.length) {
    toast(`Факт ${pointId}: ${bad.join('; ')}.`, 'error');
    (mass > 0 ? timeEl : massEl)?.focus();
    return;
  }
  const rec = state.committed.completed.find((c) => c.pointId === pointId);
  if (!rec) return;
  if (rec.mass === mass && rec.time === time) {
    state.editFact = null;
    render();
    return;
  }
  const shift = updateCompleted(state.committed, pointId, { mass, time });
  state.draft.completed = shift.completed.map((c) => ({ ...c }));
  if (!afterHistory(`Факт заезда ${pointId}: ${num(mass)} кг, ${num(time)} мин`, 'done', shift)) return;
  toast(`Факт ${pointId} сохранён: ${num(mass)} кг, ${num(time)} мин. План пересчитан по остатку.`);
}

/* --------------------------------------------------------------- сравнить с текущим планом */

function openWhatIf(title) {
  const checked = validateShift(state.draft);
  if (!checked.ok) {
    refreshInputState();
    toast('Вариант нельзя сравнить: исправьте ошибки ввода.', 'error');
    return;
  }
  const plan = planShift(checked.shift, { algorithm: 'C' });
  const changes = state.committed ? describeChanges(state.committed, checked.shift) : [];
  state.whatIf = {
    title: title ?? (changes.length ? changes.map((c) => c.text).join('; ') : 'Без изменений'),
    shift: checked.shift,
    plan,
    changes,
    diff: diffPlans(state.plan, plan),
  };
  go('shift');
}

function applyWhatIf() {
  if (!state.whatIf) return;
  const title = state.whatIf.changes.length ? undefined : 'Применён вариант';
  state.whatIf = null;
  recalc(title);
}

function revertWhatIf() {
  state.whatIf = null;
  state.draft = toDraft(state.committed, state.draft);
  refreshInputState();
  render();
  toast('Возврат к текущему плану: изменения не применены.');
}

/** Поднять лимиты машины на точный дефицит и показать вариант рядом с текущим планом. */
function tryFix(pointId, truckIndex) {
  const d = state.plan?.deferred.find((x) => x.id === pointId);
  const b = d?.blockers[truckIndex];
  if (!b) return;
  state.draft = toDraft(state.committed, state.draft);
  const t = state.draft.trucks[truckIndex];
  t.massLimit = Math.round((Number(t.massLimit) + b.massShort) * 100) / 100;
  t.timeLimit = Math.round((Number(t.timeLimit) + b.timeShort) * 100) / 100;
  refreshInputState();
  const need = [b.massShort > 0 ? `+${num(b.massShort)} кг` : '', b.timeShort > 0 ? `+${num(b.timeShort)} мин` : ''].filter(Boolean).join(' и ');
  openWhatIf(`Забрать ${pointId}: ${truckLabel(truckIndex)} ${need} к лимиту`);
}

/** Вариант от ИИ-диспетчера: готовая смена с изменениями открывается рядом с текущим планом. */
function proposeVariant(shift, title) {
  state.draft = toDraft(shift, state.draft);
  refreshInputState();
  openWhatIf(title);
  return state.whatIf;
}

/** Сценарий для демонстрации: последняя машина задерживается на 10 минут. */
function delayScenario() {
  state.draft = toDraft(state.committed, state.draft);
  const i = state.draft.trucks.length - 1;
  const t = state.draft.trucks[i];
  const before = Number(t.timeLimit);
  t.timeLimit = Math.max(1, before - 10);
  refreshInputState();
  openWhatIf(`${truckLabel(i)} задерживается: лимит времени ${num(before)} → ${num(t.timeLimit)} мин`);
}

function setFleet(count) {
  const trucks = state.draft.trucks;
  if (count === trucks.length) return;
  if (count === 1) {
    const second = trucks[1];
    if (state.draft.completed.some((c) => c.truckId === second.id)) {
      toast('У М2 есть подтверждённые вывозы — сначала отмените их отметку.', 'error');
      return;
    }
    state.parkedTruck = second;
    state.draft.trucks = [trucks[0]];
  } else {
    state.draft.trucks = [trucks[0], state.parkedTruck ?? { id: 'M2', name: 'Машина 2', massLimit: 45, timeLimit: 35 }];
  }
  if (validateShift(state.draft).ok) recalc(count === 2 ? 'В парк добавлена вторая машина' : 'Парк: одна машина');
  else render();
}

function addPoint() {
  const used = new Set(state.draft.points.map((p) => String(p.id).toUpperCase()));
  let id = '';
  for (let i = 0; i < 26 && !id; i += 1) {
    const letter = String.fromCharCode(65 + i);
    if (!used.has(letter)) id = letter;
  }
  for (let i = 1; !id; i += 1) if (!used.has(`P${i}`)) id = `P${i}`;
  state.draft.points.push({ id, name: '', material: 'Бумага', fill: '', mass: '', time: '' });
  render();
  refreshInputState();
  document.querySelector(`[data-path="points.${state.draft.points.length - 1}.name"]`)?.focus();
}

function removePoint(index) {
  const p = state.draft.points[index];
  if (state.draft.completed.some((c) => c.pointId === p.id)) {
    toast(`${p.id}: вывоз уже подтверждён — сначала отмените отметку.`, 'error');
    return;
  }
  state.draft.points.splice(index, 1);
  render();
  refreshInputState();
  toast(`Площадка ${p.id || index + 1} убрана из сводки. Нажмите «Пересчитать».`);
}

function reportProblem(pointId, truckIndex, kind) {
  const texts = {
    access: 'нет доступа к площадке',
    overfull: 'бак переполнен сильнее, чем в сводке',
    delay: 'машина задерживается',
  };
  const text = texts[kind] ?? kind;
  const entry = { at: new Date().toISOString(), pointId, truck: truckIndex, kind, text };
  state.problems.push(entry);
  if (state.plan) pushLog({ kind: 'warn', title: `Водитель ${truckLabel(truckIndex)}: ${text}${pointId ? ` (${pointId})` : ''}` });
  persist();
  state.problemOpen = false;
  render();
  toast(`Диспетчер получил сообщение: ${text}.`);
}

function exportShift() {
  const payload = {
    shift: state.committed,
    plan: {
      totals: state.plan.totals,
      trucks: state.plan.trucks.map((t) => ({
        id: t.id,
        completed: t.completed.map((c) => c.id),
        planned: t.planned.map((p) => p.id),
        usedMass: t.usedMass,
        usedTime: t.usedTime,
        remainingMass: t.remainingMass,
        remainingTime: t.remainingTime,
      })),
    },
    log: state.log,
    exportedAt: new Date().toISOString(),
  };
  download(`obhod-smena-${stamp()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  toast('Отчёт смены (данные, план, журнал) выгружен в JSON.');
}

function exportCsv() {
  const rows = [['Машина', 'Площадка', 'Название', 'Статус', 'Заполнение, %', 'Масса, кг', 'Время, мин']];
  state.plan.trucks.forEach((t, i) => {
    t.completed.forEach((c) => rows.push([truckLabel(i), c.id, c.name ?? '', 'вывоз подтверждён', c.fill, c.mass, c.time]));
    t.planned.forEach((p) => rows.push([truckLabel(i), p.id, p.name ?? '', 'в плане', p.fill, p.mass, p.time]));
  });
  state.plan.deferred.forEach((d) => rows.push(['—', d.id, d.name ?? '', d.urgent ? 'под риском (срочная)' : 'отложена', d.fill, d.mass, d.time]));
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  download(`obhod-itogi-${stamp()}.csv`, `﻿${csv}`, 'text/csv');
  toast('Итоги смены выгружены в CSV.');
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function importFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result);
      let data;
      if (file.name.toLowerCase().endsWith('.csv')) {
        data = { ...clone(state.draft), name: file.name.replace(/\.csv$/i, ''), points: parseCsv(text), completed: [] };
      } else {
        const json = JSON.parse(text);
        data = json.shift ?? json;
        data.completed ??= [];
      }
      state.draft = data;
      state.log = [];
      state.committed = null;
      state.plan = null;
      state.presetKey = null;
      if (!recalc(`Импорт из файла ${file.name}`, { kind: 'load' })) render();
    } catch (err) {
      toast(`Не удалось прочитать файл: ${err.message}`, 'error');
    }
  };
  reader.readAsText(file, 'utf-8');
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const sep = lines[0].includes(';') ? ';' : ',';
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase());
  const col = (names) => head.findIndex((h) => names.includes(h));
  const idx = {
    id: col(['id', 'точка_id', 'код']),
    name: col(['name', 'точка', 'название']),
    material: col(['material', 'материал']),
    fill: col(['fill', 'заполнение', 'fill_pct']),
    mass: col(['mass', 'масса', 'партия', 'kg']),
    time: col(['time', 'заезд', 'время', 'min']),
  };
  if (idx.id < 0 || idx.fill < 0 || idx.mass < 0 || idx.time < 0) throw new Error('нужны колонки id, fill, mass, time');
  return lines.slice(1).map((line) => {
    const c = line.split(sep).map((x) => x.trim());
    return {
      id: c[idx.id],
      name: idx.name >= 0 ? c[idx.name] : '',
      material: idx.material >= 0 ? c[idx.material] : 'Другое',
      fill: c[idx.fill],
      mass: c[idx.mass],
      time: c[idx.time],
    };
  });
}

// Прогоны, которые сравнивают режимы A · B · C, открываются на «Отчётах» — там таблица режимов.
const COMPARE_RUNS = new Set(['p12-exp', 'p12-eq', 'p13-3', 'p14-kp']);

function openCheck(key) {
  const check = state.checks?.find((c) => c.key === key);
  if (!check) return;
  state.presetKey = check.preset;
  state.customTitle = `Прогон: ${check.title}`;
  state.draft = clone(check.state);
  state.draft.completed ??= [];
  state.committed = null;
  state.plan = null;
  state.log = [];
  state.problems = [];
  recalc(`Контрольный прогон: ${check.title}`, { kind: 'load' });
  if (COMPARE_RUNS.has(key)) {
    go('reports');
    requestAnimationFrame(() => document.getElementById('modes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } else go('shift');
}

/* --------------------------------------------------------------- карта */

function mapModel() {
  const plan = state.plan;
  const geo = state.geo;
  if (!plan || !geo) return null;
  const w = state.whatIf;
  const wp = w?.plan;
  const shift = w?.shift ?? state.committed;
  const sites = w ? placeSites(shift.points, state.campus).sites : geo.sites;
  const truckOf = (p) => {
    const m = new Map();
    p.trucks.forEach((t, i) => t.planned.forEach((x) => m.set(x.id, i)));
    return m;
  };
  const cur = truckOf(plan);
  const nxt = wp ? truckOf(wp) : null;
  const doneBy = new Map(plan.trucks.flatMap((t, i) => t.completed.map((c) => [c.id, i])));
  const urgentDeferred = new Set((wp ?? plan).deferred.filter((d) => d.urgent).map((d) => d.id));
  const points = shift.points.map((p) => {
    let status = 'idle';
    let truck = null;
    if (doneBy.has(p.id)) {
      status = 'done';
      truck = doneBy.get(p.id);
    } else if (nxt) {
      if (nxt.has(p.id)) {
        truck = nxt.get(p.id);
        status = cur.get(p.id) === truck ? 'planned' : 'add';
      } else if (cur.has(p.id)) {
        status = 'drop';
        truck = cur.get(p.id);
      } else if (urgentDeferred.has(p.id)) status = 'risk';
    } else if (cur.has(p.id)) {
      status = 'planned';
      truck = cur.get(p.id);
    } else if (urgentDeferred.has(p.id)) status = 'risk';
    return { id: p.id, name: p.name, fill: p.fill, status, truck, selected: state.selected === p.id };
  });
  const routes = [];
  for (const p of points) {
    if (p.status === 'done') routes.push({ kind: 'done', truck: p.truck, pointId: p.id });
    else if (p.status === 'planned') routes.push({ kind: 'plan', truck: p.truck, pointId: p.id });
    else if (p.status === 'add') routes.push({ kind: 'proposal', truck: p.truck, pointId: p.id });
    else if (p.status === 'drop') routes.push({ kind: 'plan', truck: p.truck, pointId: p.id, dim: true });
  }
  const trucks = (wp ?? plan).trucks.map((t, i) => ({
    index: i,
    label: truckLabel(i),
    nextPointId: t.locked ? null : t.planned[0]?.id ?? null,
  }));
  // На экране «Маршруты» карта показывает выбранный рейс, остальные линии приглушены.
  let fitIds = shift.points.map((p) => p.id);
  let focus = null;
  if (state.route === 'routes') {
    focus = Math.min(state.routeTruck, plan.trucks.length - 1);
    const t = plan.trucks[focus];
    const ids = [...t.completed.map((c) => c.id), ...t.planned.map((p) => p.id)];
    if (ids.length) fitIds = ids;
    routes.forEach((r) => {
      if (r.truck !== focus) r.dim = true;
    });
    points.forEach((p) => {
      if (!ids.includes(p.id)) p.dim = true;
    });
  }
  // На главной карта — фон справа от заголовка и над карточкой смены: оставляем место под текст и карточку.
  const wide = window.innerWidth > 1080;
  const fitPadding =
    state.route === 'landing' && wide
      ? { paddingTopLeft: [Math.round(window.innerWidth * 0.5) + 30, 110], paddingBottomRight: [70, Math.round(window.innerHeight * 0.5)] }
      : state.route === 'routes'
        ? { paddingTopLeft: [40, 50], paddingBottomRight: [150, 40] }
        : { paddingTopLeft: [70, 70], paddingBottomRight: [190, 70] };
  return {
    base: geo.base,
    sites,
    points,
    routes,
    trucks: focus == null ? trucks : trucks.filter((t) => t.index === focus),
    fitIds,
    fitPadding,
    fitKey: `${state.campus}|${state.route}|${focus}|${fitIds.join(',')}|${shift.points.map((p) => p.id).join(',')}|${window.innerWidth}x${window.innerHeight}`,
    interactive: state.route !== 'landing',
    labels: state.route !== 'landing',
  };
}

function select(id) {
  state.selected = state.selected === id ? null : id;
  render();
  if (state.selected) mapView.focus(id);
}

/* --------------------------------------------------------------- маршрутизация */

const ROUTES = ['landing', 'shift', 'routes', 'sites', 'fleet', 'reports', 'driver'];

function go(route, extra = '') {
  if (route === 'driver' && extra && state.committed) {
    const id = extra.replace(/^\//, '').toUpperCase();
    const i = state.committed.trucks.findIndex((t) => t.id.toUpperCase() === id);
    if (i >= 0) state.driverTruck = i;
  }
  const hash = route === 'landing' ? '#/' : `#/${route}${extra}`;
  if (location.hash !== hash) history.pushState(null, '', hash);
  state.route = route;
  render();
  window.scrollTo(0, 0);
}

function fromHash() {
  const [, route, arg] = location.hash.replace(/^#/, '').split('/');
  state.route = ROUTES.includes(route) ? route : 'landing';
  if (state.route === 'driver' && arg && state.committed) {
    const i = state.committed.trucks.findIndex((t) => t.id.toUpperCase() === arg.toUpperCase());
    if (i >= 0) state.driverTruck = i;
  }
}

/* --------------------------------------------------------------- отрисовка */

function render() {
  const focused = document.activeElement?.dataset?.path;
  const scrollers = {};
  document.querySelectorAll('[data-keep-scroll]').forEach((el) => (scrollers[el.dataset.keepScroll] = el.scrollTop));
  document.body.dataset.route = state.route;
  if (state.route === 'landing') {
    barsRoute = 'landing';
    $app.innerHTML = renderLanding(state);
    const slot = document.querySelector('.l-map .map-slot');
    if (slot) {
      mapView.mount(slot);
      mapView.update(mapModel());
    }
    return;
  }
  const page = {
    shift: renderShift,
    routes: renderRoutes,
    sites: renderSites,
    fleet: renderFleet,
    reports: renderReports,
    driver: renderDriver,
  }[state.route](state);
  $app.innerHTML = renderShell(state, page);
  document.querySelectorAll('[data-keep-scroll]').forEach((el) => {
    if (scrollers[el.dataset.keepScroll]) el.scrollTop = scrollers[el.dataset.keepScroll];
  });
  if (focused) document.querySelector(`input[data-path="${CSS.escape(focused)}"], select[data-path="${CSS.escape(focused)}"]`)?.focus();
  const slot = document.querySelector('.map-slot');
  if (slot) {
    mapView.mount(slot);
    mapView.update(mapModel());
  }
  refreshFieldMarks();
  animateBars();
  if (state.problemOpen) document.querySelector('.sheet button')?.focus();
}

// Полосы вырастают только при входе в раздел; при обновлении того же экрана — сразу на месте.
let barsRoute = null;
function animateBars() {
  const fresh = barsRoute !== state.route;
  barsRoute = state.route;
  const bars = document.querySelectorAll('[data-w]');
  if (fresh) {
    requestAnimationFrame(() => bars.forEach((el) => (el.style.width = el.dataset.w)));
    return;
  }
  bars.forEach((el) => {
    el.style.transition = 'none';
    el.style.width = el.dataset.w;
  });
  requestAnimationFrame(() => bars.forEach((el) => (el.style.transition = '')));
}

function refreshFieldMarks() {
  document.querySelectorAll('input[data-path], select[data-path]').forEach((el) => {
    const p = el.dataset.path;
    const wrap = el.closest('.field') ?? el;
    wrap.classList.toggle('is-error', state.errorPaths.has(p));
    wrap.classList.toggle('is-changed', state.changedPaths.has(p));
  });
}

/* --------------------------------------------------------------- подсказки */

function toast(message, kind = 'info') {
  const box = document.getElementById('toasts');
  if ([...box.children].some((el) => el.textContent === message && !el.classList.contains('is-out'))) return;
  const el = document.createElement('div');
  el.className = `toast${kind === 'error' ? ' is-error' : ''}`;
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  box.append(el);
  setTimeout(() => el.classList.add('is-out'), 3800);
  setTimeout(() => el.remove(), 4300);
}

/* --------------------------------------------------------------- события */

let lastHistoryClick = -Infinity;

function bindEvents() {
  document.addEventListener('input', (e) => {
    if (e.target.matches('[data-path]')) onInput(e.target);
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('select[data-path]')) onInput(e.target);
    if (e.target.id === 'preset' && e.target.value) loadPreset(e.target.value);
    if (e.target.id === 'import-file' && e.target.files[0]) {
      importFile(e.target.files[0]);
      e.target.value = '';
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.problemOpen) {
      state.problemOpen = false;
      render();
      return;
    }
    if (e.key === 'Escape' && state.whatIf) {
      revertWhatIf();
      return;
    }
    if (e.key === 'Enter' && e.target.matches('input[data-fact]')) {
      e.preventDefault();
      saveFact(e.target.dataset.fact.split(':')[0]);
      return;
    }
    if (e.key === 'Escape' && e.target.matches('input[data-fact]')) {
      state.editFact = null;
      render();
      return;
    }
    if (e.key === 'Enter' && e.target.matches('input[data-path]')) {
      e.preventDefault();
      recalc();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-action][tabindex]:not(button):not(a)')) {
      e.preventDefault();
      e.target.click();
      return;
    }
    if (e.key === 'Enter' && state.whatIf && !e.target.matches('input, select, textarea, button')) {
      e.preventDefault();
      applyWhatIf();
    }
  });
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-go]');
    if (link) {
      e.preventDefault();
      go(link.dataset.go, link.dataset.arg ?? '');
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const a = el.dataset.action;
    if (a === 'complete' || a === 'undo') {
      const now = performance.now();
      if (now - lastHistoryClick < 700) return;
      lastHistoryClick = now;
    }
    if (a === 'recalc') recalc();
    else if (a === 'complete') {
      el.disabled = true;
      complete(el.dataset.point, el.dataset.truck);
    } else if (a === 'undo') undo(el.dataset.point);
    else if (a === 'whatif') openWhatIf();
    else if (a === 'whatif-apply') applyWhatIf();
    else if (a === 'whatif-revert') revertWhatIf();
    else if (a === 'try-fix') tryFix(el.dataset.point, Number(el.dataset.truckIndex));
    else if (a === 'fix-next') {
      const d = state.plan.deferred.find((x) => x.id === el.dataset.point);
      const open = d ? d.blockers.map((b, i) => (b.locked ? -1 : i)).filter((i) => i >= 0) : [];
      if (!open.length) return;
      const cur = state.fixTruck[d.id] ?? d.fix?.index ?? open[0];
      state.fixTruck[d.id] = open[(open.indexOf(cur) + 1) % open.length];
      render();
    } else if (a === 'delay') delayScenario();
    else if (a === 'select') select(el.dataset.point);
    else if (a === 'base') {
      state.mapBase = el.dataset.base;
      mapView.setBase(state.mapBase);
      document.querySelectorAll('[data-action="base"]').forEach((b) => b.classList.toggle('is-on', b.dataset.base === state.mapBase));
    }
    else if (a === 'route-truck') {
      state.routeTruck = Number(el.dataset.index);
      render();
    } else if (a === 'driver-truck') {
      state.driverTruck = Number(el.dataset.index);
      history.replaceState(null, '', `#/driver/${state.plan?.trucks[state.driverTruck]?.id ?? 'M1'}`);
      render();
    } else if (a === 'fact-edit') {
      state.editFact = el.dataset.point;
      render();
      document.querySelector(`[data-fact="${CSS.escape(el.dataset.point)}:mass"]`)?.select();
    } else if (a === 'fact-save') saveFact(el.dataset.point);
    else if (a === 'fact-cancel') {
      state.editFact = null;
      render();
    } else if (a === 'breakdown') {
      state.breakdown = state.breakdown === el.dataset.key ? null : el.dataset.key;
      render();
    } else if (a === 'step') step(el.dataset.stepPath, Number(el.dataset.delta));
    else if (a === 'fleet') setFleet(Number(el.dataset.count));
    else if (a === 'add-point') addPoint();
    else if (a === 'remove-point') removePoint(Number(el.dataset.index));
    else if (a === 'reset') state.presetKey && loadPreset(state.presetKey, { reason: 'Сброс к исходной смене' });
    else if (a === 'export') exportShift();
    else if (a === 'export-csv') exportCsv();
    else if (a === 'import') document.getElementById('import-file').click();
    else if (a === 'focus') {
      const path = el.dataset.target;
      go(path.startsWith('trucks') ? 'fleet' : 'sites');
      document.querySelector(`input[data-path="${CSS.escape(path)}"], select[data-path="${CSS.escape(path)}"]`)?.focus();
    } else if (a === 'open-check') openCheck(el.dataset.check);
    else if (a === 'problem-open') {
      state.problemOpen = true;
      render();
    } else if (a === 'problem-close') {
      state.problemOpen = false;
      render();
      document.querySelector('.ph-problem')?.focus();
    } else if (a === 'problem') reportProblem(el.dataset.point || null, Number(el.dataset.truck), el.dataset.kind);
    else if (a === 'problems-clear') {
      state.problems = [];
      persist();
      render();
    }
  });
  window.addEventListener('popstate', () => {
    fromHash();
    render();
  });
}

/* --------------------------------------------------------------- хранение */

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        presetKey: state.presetKey,
        draft: state.draft,
        committed: state.committed,
        log: state.log,
        lastCalcAt: state.lastCalcAt,
        problems: state.problems,
      }),
    );
  } catch {
    /* хранилище недоступно */
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!saved?.committed) return false;
    const checked = validateShift(saved.committed);
    if (!checked.ok) return false;
    state.presetKey = saved.presetKey;
    commit(checked.shift);
    state.draft = saved.draft ?? toDraft(checked.shift);
    state.log = saved.log ?? [];
    state.problems = saved.problems ?? [];
    state.lastCalcAt = saved.lastCalcAt;
    const d = validateShift(state.draft);
    state.errors = d.errors;
    state.errorPaths = new Set(d.errors.map((e) => e.path));
    state.changedPaths = changedPaths();
    state.pendingChanges = d.ok ? describeChanges(state.committed, d.shift).map((c) => c.text) : [];
    state.dirty = !d.ok || state.changedPaths.size > 0;
    return true;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- старт */

window.__obhod = { state, loadPreset, recalc, complete, undo, go, openWhatIf, delayScenario, tryFix, applyWhatIf, revertWhatIf, select, proposeVariant, toast, focusPoint: (id) => mapView.focus(id) };

async function start() {
  bindEvents();
  try {
    const def = await loadPresets();
    if (!restore()) loadPreset(def, { silent: true });
    fromHash();
    render();
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY || state.dirty) return;
      const prev = state.plan;
      if (!restore()) return;
      state.prevPlan = prev;
      state.lastDiff = diffPlans(prev, state.plan);
      state.showDelta = Boolean(prev);
      render();
      toast('Смена обновлена в другой вкладке: план пересчитан по сохранённым данным.');
    });
  } catch (err) {
    $app.innerHTML = `<div class="fatal"><h1>Не удалось загрузить данные смены</h1>
      <p>Откройте приложение через локальный сервер: <code>npm start</code> → http://localhost:5173/obhod/. ${esc(err.message)}</p></div>`;
  }
}

start();
