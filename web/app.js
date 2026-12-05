// Диспетчерская: состояние экрана, действия диспетчера, журнал смены.
// Расчёт — общий модуль src/core (тот же код проверяют тесты и эксперимент).

import {
  ALGORITHMS,
  conditionsOf,
  decisionFunnel,
  diffPlans,
  isCompleted,
  markCompleted,
  parseNumber,
  photoLevel,
  planShift,
  undoCompleted,
  updateCompleted,
  validateShift,
  whyNotMoreUrgent,
} from '../src/core/index.js';
import { bruteForce } from '../experiments/bruteforce.js';
import { basisLine, renderCommitBar, renderInputs, renderLog, renderPlan, renderVerdict, renderWhatIf } from './views/console.js';
import { renderDriver } from './views/driver.js';
import { renderCompare } from './views/compare.js';
import { renderChecks } from './views/checks.js';
import { buildControlRuns } from '../src/checks/control-runs.js';
import { binGlyph, esc, icon, num, time, truckLabel } from './lib/dom.js';
import {
  addToJournal,
  compressPhoto,
  deletePhoto,
  getPhoto,
  hydratePhotos,
  newPhotoId,
  photoHints,
  removeFromJournal,
  samplePhotoFile,
  savePhoto,
} from './lib/photos.js';
import { startTour } from './tour.js';

const STORAGE_KEY = 'greentech-dispatch/v2';
const VERIFY_LIMIT = 200000; // до (k+1)^n вариантов сверяем план с полным перебором прямо в браузере

const state = {
  view: 'console',
  presets: [],
  presetKey: null,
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
  flash: new Set(),
  showDelta: false,
  compare: null,
  lastDiff: null, // что изменилось при последнем пересчёте — для подсветки строк
  breakdown: null, // какой итог раскрыт по строкам: urgent | mass | time | points
  whatIf: null, // вариант «Сравнить с текущим планом» до применения
  editFact: null, // выполненный заезд, факт которого правится
  driverTruck: 0,
  pendingPhotos: {}, // pointId → { id, level, at }: фото бака снято, заезд ещё не отмечен
  photoHints: new Map(), // заполнение по фото прошлых вывозов для точек смены
};

const $view = document.getElementById('view');
const clone = (x) => JSON.parse(JSON.stringify(x));
const parseNum = (v) => Number(String(v ?? '').trim().replace(',', '.'));

/* --------------------------------------------------------------- данные */

async function loadPresets() {
  const index = await fetch('data/presets/index.json').then((r) => r.json());
  const loaded = await Promise.all(
    index.presets.map(async (p) => ({ ...p, data: await fetch(p.file).then((r) => r.json()) })),
  );
  state.presets = loaded;
  state.checks = buildControlRuns(Object.fromEntries(loaded.map((p) => [p.key, p.data])));
  // Итоги эксперимента (npm run experiment) — необязательны для работы экрана.
  fetch('experiments/results/results.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      state.compare = data;
      if (state.view === 'compare') render();
    })
    .catch(() => {});
  return index.default;
}

function presetSelect() {
  const sel = document.getElementById('preset');
  const groups = {};
  for (const p of state.presets) (groups[p.group] ??= []).push(p);
  sel.innerHTML = Object.entries(groups)
    .map(
      ([g, list]) =>
        `<optgroup label="${esc(g)}">${list.map((p) => `<option value="${esc(p.key)}">${esc(p.title)}</option>`).join('')}</optgroup>`,
    )
    .join('');
  if (state.presetKey) sel.value = state.presetKey;
}

function loadPreset(key, { reason = 'Загрузка смены' } = {}) {
  const preset = state.presets.find((p) => p.key === key);
  if (!preset) return;
  document.activeElement?.blur?.();
  state.presetKey = key;
  discardPendingPhotos();
  const data = clone(preset.data);
  data.completed ??= [];
  state.draft = data;
  state.committed = null;
  state.plan = null;
  state.prevPlan = null;
  state.log = [];
  document.getElementById('preset').value = key;
  recalc(reason, { kind: 'load' });
}

/* --------------------------------------------------------------- расчёт */

function recalc(title = 'Пересчёт плана', { kind = 'calc' } = {}) {
  const checked = validateShift(state.draft);
  state.errors = checked.errors;
  state.errorPaths = new Set(checked.errors.map((e) => e.path));
  if (!checked.ok) {
    refreshInputState();
    toast(`Расчёт не выполнен: ${checked.errors.length} ${checked.errors.length === 1 ? 'ошибка' : 'ошибки'} ввода. Последний корректный план сохранён.`, 'error');
    const first = document.querySelector(`[data-path="${CSS.escape(checked.errors[0].path)}"]`);
    first?.focus();
    return false;
  }
  const prevShift = state.committed;
  const changes = prevShift ? describeChanges(prevShift, checked.shift) : [];
  state.committed = checked.shift;
  state.prevPlan = state.plan;
  state.plan = planShift(checked.shift, { algorithm: 'C' });
  state.explain = explainFor(checked.shift, state.plan);
  state.verification = verify(checked.shift, state.plan);
  state.lastCalcAt = new Date().toISOString();
  state.showDelta = Boolean(state.prevPlan) && kind !== 'load';
  markFlash();
  const diff = diffPlans(state.prevPlan, state.plan);
  state.lastDiff = kind === 'load' ? null : diff;
  state.whatIf = null;
  state.editFact = null;
  const noChanges = kind === 'calc' && prevShift && changes.length === 0;
  pushLog({
    kind: state.plan.trucks.some((t) => t.locked) ? 'warn' : kind === 'load' ? 'calc' : kind,
    title:
      kind === 'load'
        ? `${title}: ${checked.shift.name}`
        : noChanges
          ? 'Повторный расчёт без изменений'
          : title === 'Пересчёт плана' && changes.length
            ? `Пересчёт: ${lowerFirstWord(changes[0].text)}${changes.length > 1 ? ` и ещё ${changes.length - 1}` : ''}`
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
  // Сигнал для тура «Пройти демо»: план пересчитан и экран уже перерисован.
  document.dispatchEvent(new CustomEvent('dispatch:recalc', { detail: { kind } }));
  return true;
}

/** «Лимит массы…» → «лимит массы…», но «D: заполнение…» остаётся с ID точки как есть. */
function lowerFirstWord(text) {
  return /^[А-ЯЁ][а-яё]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function explainFor(shift, plan) {
  return { funnel: decisionFunnel(shift, plan), more: whyNotMoreUrgent(shift, plan) };
}

function verify(shift, plan) {
  const k = shift.trucks.length;
  const total = (k + 1) ** plan.stats.freePoints;
  if (total > VERIFY_LIMIT) return null;
  const ref = bruteForce(shift);
  const ok = ref.urgent === plan.totals.urgent && ref.mass === plan.totals.mass && ref.time === plan.totals.time;
  return {
    ok,
    enumerated: ref.enumerated,
    title: `Независимый перебор: ${ref.urgent} срочн., ${num(ref.mass)} кг, ${num(ref.time)} мин · оптимальных вариантов ${ref.optimalCount} из ${ref.feasibleCount} допустимых`,
  };
}

function markFlash() {
  state.flash = new Set();
  if (!state.prevPlan) return;
  const a = state.prevPlan.totals;
  const b = state.plan.totals;
  if (a.urgent !== b.urgent) state.flash.add('urgent');
  if (a.mass !== b.mass) state.flash.add('mass');
  if (a.time !== b.time) state.flash.add('time');
  if (a.points !== b.points) state.flash.add('points');
}

/** Нормализованная смена → черновик для полей ввода (сохраняем подпись источника). */
function toDraft(shift, prevDraft) {
  return {
    name: shift.name,
    source: prevDraft?.source ?? shift.source ?? '',
    trucks: shift.trucks.map((t) => ({ ...t })),
    points: shift.points.map((p) => ({ ...p })),
    completed: shift.completed.map((c) => ({ ...c })),
  };
}

/* --------------------------------------------------------------- журнал */

function pushLog({ kind, title, changes, diff }) {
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
      locked: plan.trucks.filter((t) => t.locked).map((t) => truckLabel(t.index)),
    },
  });
  if (state.log.length > 80) state.log.shift();
}

function describeChanges(prev, next) {
  const out = [];
  const tName = (id) => truckLabel(next.trucks.findIndex((t) => t.id === id) >= 0 ? next.trucks.findIndex((t) => t.id === id) : prev.trucks.findIndex((t) => t.id === id));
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
      out.push({ text: `Добавлена точка ${pt.id}`, point: pt.id });
      continue;
    }
    for (const [f, label, unit] of fields) {
      if (old[f] !== pt[f]) out.push({ text: `${pt.id}: ${label} ${num(old[f])} → ${num(pt[f])}${unit}`, point: pt.id });
    }
    if (old.name !== pt.name || old.material !== pt.material) out.push({ text: `${pt.id}: описание изменено`, point: pt.id });
  }
  for (const old of prev.points) if (!next.points.some((x) => x.id === old.id)) out.push({ text: `Удалена точка ${old.id}`, point: old.id });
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
  const path = target.dataset.path;
  setByPath(state.draft, path, target.value);
  if (path.endsWith('.fill')) {
    const row = target.closest('tr');
    const fill = parseNum(target.value);
    row?.classList.toggle('is-urgent', fill >= 85);
    const glyph = row?.querySelector('.bin');
    if (glyph) glyph.outerHTML = binGlyph(fill, fill >= 85);
  }
  if (path.endsWith('.material')) {
    target.closest('td')?.style.setProperty('--mat', `var(--${materialVar(target.value)})`);
  }
  refreshInputState();
}

function materialVar(name) {
  return { Бумага: 'paper', Пластик: 'plastic', Стекло: 'glass', Металл: 'metal', Органика: 'organic' }[name] ?? 'other';
}

/** Пересчитывает ошибки и признаки изменений и обновляет только классы полей и панель пересчёта. */
function refreshInputState() {
  const checked = validateShift(state.draft);
  state.errors = checked.errors;
  state.errorPaths = new Set(checked.errors.map((e) => e.path));
  state.changedPaths = changedPaths();
  state.pendingChanges = checked.ok && state.committed ? describeChanges(state.committed, checked.shift).map((c) => c.text) : [];
  state.dirty = !checked.ok || state.changedPaths.size > 0 || state.pendingChanges.length > 0;
  document.querySelectorAll('[data-path]').forEach((el) => {
    const p = el.dataset.path;
    const wrap = el.closest('.field') ?? el;
    wrap.classList.toggle('is-error', state.errorPaths.has(p));
    wrap.classList.toggle('is-changed', state.changedPaths.has(p));
    const err = state.errors.find((e) => e.path === p);
    if (err) el.setAttribute('title', err.message);
    else el.removeAttribute('title');
  });
  const bar = document.getElementById('commit-bar');
  if (bar) bar.innerHTML = renderCommitBar(state);
  const verdict = document.querySelector('.verdict');
  if (verdict) {
    verdict.classList.toggle('is-stale', state.dirty);
    verdict.innerHTML = renderVerdict(state);
  }
  // Подпись «по каким данным рассчитан план» переключается в предупреждение, пока ввод не применён.
  const basis = document.querySelector('.basis');
  if (basis) {
    const wasOpen = basis.open;
    basis.outerHTML = basisLine(state);
    if (wasOpen) document.querySelector('.basis')?.setAttribute('open', '');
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
  return out;
}

/* --------------------------------------------------------------- действия */

function complete(pointId, truckId) {
  if (state.dirty) {
    toast('Сначала пересчитайте план с новыми данными, затем отмечайте заезды.', 'error');
    return;
  }
  // Повторный клик (или клик по устаревшей кнопке) не должен учесть груз второй раз.
  if (isCompleted(state.committed, pointId)) {
    toast(`${pointId} уже отмечена выполненной — груз учтён один раз.`);
    return;
  }
  const planned = state.plan?.trucks.find((t) => t.id === truckId)?.planned.some((p) => p.id === pointId);
  if (!planned) {
    toast(`${pointId} не входит в текущий рейс этой машины — план уже изменился.`, 'error');
    render();
    return;
  }
  // Фото бака снято — без отметки заполнения не принимаем: иначе снимок ничего не скажет о площадке.
  const pending = state.pendingPhotos[pointId];
  if (pending && !pending.level) {
    toast(`Отметьте, насколько полон бак ${pointId} на фото, или переснимите.`, 'error');
    render();
    return;
  }
  const photo = pending ? { id: pending.id, level: pending.level, at: pending.at } : null;
  const at = new Date().toISOString();
  const shift = markCompleted(state.committed, pointId, truckId, at, photo ? { photo } : {});
  state.draft.completed = shift.completed.map((c) => ({ ...c }));
  const ti = shift.trucks.findIndex((t) => t.id === truckId);
  let photoText = '';
  if (photo) {
    addToJournal({ point: shift.points.find((p) => p.id === pointId), photo, truckId, shift: shift.name });
    delete state.pendingPhotos[pointId];
    photoText = ` · фото: ${photoLevel(photo.level).label.toLowerCase()}`;
  }
  recalcAfterHistory(`Заезд ${pointId} выполнен · ${truckLabel(ti)}${photoText}`, 'done');
  toast(`${pointId} отмечена выполненной (${truckLabel(ti)})${photoText}. Груз и время зафиксированы, план пересчитан по остатку.`);
}

function undo(pointId) {
  if (state.dirty) {
    toast('Сначала пересчитайте план с новыми данными.', 'error');
    return;
  }
  // Фото не пропадает: возвращается к точке, и при повторной отметке его не нужно переснимать.
  const rec = state.committed.completed.find((c) => c.pointId === pointId);
  if (rec?.photo) {
    removeFromJournal(rec.photo.id);
    state.pendingPhotos[pointId] = { ...rec.photo };
  }
  const shift = undoCompleted(state.committed, pointId);
  state.draft.completed = shift.completed.map((c) => ({ ...c }));
  recalcAfterHistory(`Отметка ${pointId} отменена`, 'undo');
}

function recalcAfterHistory(title, kind) {
  const checked = validateShift(state.draft);
  if (!checked.ok) return;
  state.committed = checked.shift;
  state.prevPlan = state.plan;
  state.plan = planShift(checked.shift, { algorithm: 'C' });
  state.explain = explainFor(checked.shift, state.plan);
  state.verification = verify(checked.shift, state.plan);
  state.lastCalcAt = new Date().toISOString();
  state.showDelta = true;
  markFlash();
  state.lastDiff = diffPlans(state.prevPlan, state.plan);
  state.whatIf = null;
  state.editFact = null;
  pushLog({ kind, title, changes: [], diff: state.lastDiff });
  persist();
  render();
}

/* --------------------------------------------------------------- факт заезда */

function saveFact(pointId) {
  const massEl = document.querySelector(`[data-fact="${CSS.escape(pointId)}:mass"]`);
  const timeEl = document.querySelector(`[data-fact="${CSS.escape(pointId)}:time"]`);
  const mass = parseNumber(massEl?.value);
  const time = parseNumber(timeEl?.value);
  const bad = [];
  if (!(mass > 0)) bad.push('масса — число больше 0 кг');
  if (!(time > 0)) bad.push('время — число больше 0 мин');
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
  recalcAfterHistory(`Факт заезда ${pointId}: ${num(mass)} кг, ${num(time)} мин`, 'done');
  toast(`Факт ${pointId} сохранён: ${num(mass)} кг, ${num(time)} мин. План пересчитан по остатку.`);
}

/* --------------------------------------------------------------- фото бака */

async function takePhoto(pointId, file, { credit } = {}) {
  if (!file?.type?.startsWith('image/')) {
    toast('Нужен снимок бака: выберите фото.', 'error');
    return;
  }
  let images;
  try {
    images = await compressPhoto(file);
  } catch {
    toast('Не удалось прочитать фото — попробуйте снять ещё раз.', 'error');
    return;
  }
  const id = newPhotoId();
  const at = new Date().toISOString();
  const truckId = state.plan?.trucks[state.driverTruck]?.id ?? '';
  try {
    await savePhoto({ id, ...images, pointId, truckId, at, ...(credit ? { credit } : {}) });
  } catch {
    toast('Фото не сохранилось: в браузере нет места или хранилище отключено.', 'error');
    return;
  }
  const prev = state.pendingPhotos[pointId];
  if (prev) deletePhoto(prev.id).catch(() => {});
  state.pendingPhotos[pointId] = { id, level: null, at };
  render();
  toast(`Фото бака ${pointId} сохранено. Отметьте, насколько он полон.`);
}

/** Демо без камеры: настоящий снимок контейнера из web/assets/photos проходит тот же путь, что фото с телефона. */
async function useSamplePhoto(pointId) {
  const index = state.committed?.points.findIndex((p) => p.id === pointId) ?? 0;
  let sample;
  try {
    sample = await samplePhotoFile(Math.max(0, index));
  } catch {
    toast('Пример фото не загрузился — откройте демо через сервер и попробуйте ещё раз.', 'error');
    return;
  }
  await takePhoto(pointId, sample.file, { credit: sample.credit });
}

function setPhotoLevel(pointId, level) {
  const pending = state.pendingPhotos[pointId];
  if (!pending || !photoLevel(level)) return;
  pending.level = level;
  render();
}

/** Подставить заполнение по фото прошлых вывозов; план пересчитывает диспетчер, как после любой правки. */
function applyPhotoFill(index, fill) {
  const input = document.querySelector(`[data-path="points.${index}.fill"]`);
  if (!input || input.readOnly) return;
  const id = state.draft.points[index]?.id ?? '';
  if (parseNum(input.value) === fill) {
    toast(`${id}: заполнение уже совпадает с оценкой по фото — ${fill} %.`);
    return;
  }
  input.value = String(fill);
  onInput(input);
  renderInputsOnly();
  toast(`${id}: заполнение ${fill} % по фото прошлых вывозов. Пересчитайте план, чтобы применить.`);
}

function discardPendingPhotos() {
  for (const p of Object.values(state.pendingPhotos)) deletePhoto(p.id).catch(() => {});
  state.pendingPhotos = {};
}

function openPhoto(id) {
  closePhoto();
  const rec = state.committed?.completed.find((c) => c.photo?.id === id);
  const pending = Object.entries(state.pendingPhotos).find(([, p]) => p.id === id);
  const pointId = rec?.pointId ?? pending?.[0] ?? '';
  const photo = rec?.photo ?? pending?.[1];
  const level = photoLevel(photo?.level);
  const caption = [`Точка ${pointId}`, level ? `заполнение: ${level.label.toLowerCase()}` : 'заполнение не отмечено', photo?.at ? `снято в ${time(photo.at)}` : '']
    .filter(Boolean)
    .join(' · ');
  const box = document.createElement('div');
  box.className = 'photo-lightbox';
  box.dataset.action = 'photo-close';
  box.innerHTML = `<figure><img data-photo="${esc(id)}" data-kind="full" alt="Фото бака ${esc(pointId)}"><figcaption>${esc(caption)}</figcaption></figure>
    <button class="photo-close" data-action="photo-close" aria-label="Закрыть фото">${icon('x')}</button>`;
  document.body.append(box);
  hydratePhotos(box);
  // Пример для демо подписывается автором и лицензией (CC BY-SA требует указать авторство).
  getPhoto(id)
    .then((photoRec) => {
      if (!photoRec?.credit) return;
      const credit = document.createElement('small');
      credit.className = 'photo-credit';
      credit.textContent = photoRec.credit;
      box.querySelector('figcaption')?.append(credit);
    })
    .catch(() => {});
}

function closePhoto() {
  document.querySelectorAll('.photo-lightbox').forEach((el) => el.remove());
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
  render();
  document.querySelector('.whatif [data-action="whatif-apply"]')?.focus();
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
  render();
  refreshInputState();
  toast('Возврат к действующей смене: черновик изменений отброшен.');
}

/** Вариант от ИИ-диспетчера: готовая смена с изменениями открывается рядом с действующим планом. */
function proposeVariant(shift, title) {
  state.draft = toDraft(shift, state.draft);
  if (state.view === 'console') renderInputsOnly();
  refreshInputState();
  openWhatIf(title);
  return state.whatIf;
}

/** «Что изменить, чтобы забрать точку»: поднять лимиты машины на дефицит и показать вариант рядом. */
function tryFix(pointId, truckIndex) {
  const d = state.plan?.deferred.find((x) => x.id === pointId);
  const b = d?.blockers[truckIndex];
  if (!b) return;
  state.draft = toDraft(state.committed, state.draft);
  const t = state.draft.trucks[truckIndex];
  t.massLimit = Math.round((Number(t.massLimit) + b.massShort) * 100) / 100;
  t.timeLimit = Math.round((Number(t.timeLimit) + b.timeShort) * 100) / 100;
  renderInputsOnly();
  refreshInputState();
  openWhatIf(`Чтобы забрать ${pointId}: ${truckLabel(truckIndex)} ${[b.massShort > 0 ? `+${num(b.massShort)} кг` : '', b.timeShort > 0 ? `+${num(b.timeShort)} мин` : ''].filter(Boolean).join(' и ')} к лимиту`);
}

function setFleet(count) {
  const trucks = state.draft.trucks;
  if (count === trucks.length) return;
  if (count === 1) {
    const second = trucks[1];
    if (state.draft.completed.some((c) => c.truckId === second.id)) {
      toast('У М2 есть выполненные заезды — сначала отмените их отметку.', 'error');
      return;
    }
    state.parkedTruck = second;
    state.draft.trucks = [trucks[0]];
  } else {
    state.draft.trucks = [trucks[0], state.parkedTruck ?? { id: 'M2', name: 'Машина 2', massLimit: 45, timeLimit: 35 }];
  }
  const ok = validateShift(state.draft).ok;
  if (ok) recalc(count === 2 ? 'В парк добавлена вторая машина' : 'Парк: одна машина');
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
  renderInputsOnly();
  refreshInputState();
  const idx = state.draft.points.length - 1;
  document.querySelector(`[data-path="points.${idx}.name"]`)?.focus();
}

function removePoint(index) {
  const p = state.draft.points[index];
  state.draft.points.splice(index, 1);
  renderInputsOnly();
  refreshInputState();
  toast(`Точка ${p.id || index + 1} удалена из сводки. Нажмите «Пересчитать».`);
}

function resetShift() {
  if (!state.presetKey) return;
  loadPreset(state.presetKey, { reason: 'Сброс к исходной смене' });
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
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `smena-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Смена, план и журнал выгружены в JSON.');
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
  if (idx.id < 0 || idx.fill < 0 || idx.mass < 0 || idx.time < 0) {
    throw new Error('нужны колонки id, fill, mass, time');
  }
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

/* --------------------------------------------------------------- отрисовка */

function render() {
  document.querySelectorAll('.nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === state.view ? 'page' : 'false'));
  document.body.dataset.view = state.view;
  const overlay = document.getElementById('overlay');
  if (overlay) overlay.innerHTML = state.whatIf ? renderWhatIf(state) : '';
  if (state.view === 'console') {
    state.photoHints = photoHints(state.draft?.points);
    renderConsole();
  } else if (state.view === 'driver') {
    $view.innerHTML = `<div class="page driver-page">${renderDriver(state)}</div>`;
  } else if (state.view === 'compare') {
    $view.innerHTML = `<div class="page">${renderCompare(state)}</div>`;
  } else {
    $view.innerHTML = `<div class="page">${renderChecks(state)}</div>`;
  }
  hydratePhotos($view);
  document.dispatchEvent(new CustomEvent('ai:context'));
}

function renderConsole() {
  const scroll = {};
  document.querySelectorAll('.pane').forEach((p) => (scroll[p.id] = p.scrollTop));
  const widths = new Map();
  document.querySelectorAll('.seg-bar[data-key]').forEach((el) => widths.set(el.dataset.key, el.style.width));
  const focused = document.activeElement?.dataset?.path;

  $view.innerHTML = `
    <div class="console">
      <section class="pane pane-input" id="pane-input">${renderInputs(state)}</section>
      <section class="pane pane-plan" id="pane-plan">${state.plan ? renderPlan(state) : ''}</section>
      <aside class="pane pane-log" id="pane-log">${renderLog(state)}</aside>
    </div>`;

  document.querySelectorAll('.pane').forEach((p) => {
    if (scroll[p.id]) p.scrollTop = scroll[p.id];
  });
  if (focused) document.querySelector(`[data-path="${CSS.escape(focused)}"]`)?.focus();

  // Плавный переход полос загрузки от прежнего плана к новому.
  const bars = [...document.querySelectorAll('.seg-bar[data-key]')];
  bars.forEach((el) => {
    el.dataset.target = el.style.width;
    el.style.transition = 'none';
    el.style.width = widths.get(el.dataset.key) ?? '0%';
  });
  void document.body.offsetWidth;
  bars.forEach((el) => {
    el.style.transition = '';
    el.style.width = el.dataset.target;
  });
  state.flash = new Set();
}

function renderInputsOnly() {
  const pane = document.getElementById('pane-input');
  if (!pane) return render();
  const top = pane.scrollTop;
  pane.innerHTML = renderInputs(state);
  pane.scrollTop = top;
}

/* --------------------------------------------------------------- подсказки */

let toastTimer;
function toast(message, kind = 'info') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast${kind === 'error' ? ' is-error' : ''}`;
  el.innerHTML = `${icon(kind === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  box.append(el);
  clearTimeout(toastTimer);
  setTimeout(() => el.remove(), 4200);
}

const tip = document.createElement('div');
tip.className = 'tip';
document.body.append(tip);

/* --------------------------------------------------------------- события */

function linkPoint(id, on) {
  if (!id) return;
  document.querySelectorAll(`[data-point="${CSS.escape(id)}"]`).forEach((el) => el.classList.toggle('is-linked', on));
}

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
    if (e.target.matches('input[data-photo-input]') && e.target.files[0]) {
      takePhoto(e.target.dataset.photoInput, e.target.files[0]);
      e.target.value = '';
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.querySelector('.photo-lightbox')) {
      closePhoto();
      return;
    }
    if (e.key === 'Escape' && state.whatIf) {
      state.whatIf = null;
      render();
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
    }
  });
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('.nav button');
    if (nav) {
      setView(nav.dataset.view);
      return;
    }
    if (e.target.classList.contains('whatif-backdrop')) {
      state.whatIf = null;
      render();
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const a = el.dataset.action;
    // Двойной клик: после отметки список перерисовывается, и второй клик попал бы в соседнюю
    // кнопку («Отменить» или следующий заезд). Действия с историей принимаем не чаще раза в 0,7 с.
    if (a === 'complete' || a === 'undo') {
      const now = performance.now();
      if (now - lastHistoryClick < 700) return;
      lastHistoryClick = now;
    }
    if (a === 'recalc') recalc();
    else if (a === 'complete') {
      el.disabled = true;
      complete(el.dataset.point, el.dataset.truck);
    } else if (a === 'whatif') openWhatIf();
    else if (a === 'whatif-apply') applyWhatIf();
    else if (a === 'whatif-revert') revertWhatIf();
    else if (a === 'whatif-close') {
      state.whatIf = null;
      render();
    } else if (a === 'try-fix') tryFix(el.dataset.point, Number(el.dataset.truckIndex));
    else if (a === 'breakdown') {
      state.breakdown = state.breakdown === el.dataset.key ? null : el.dataset.key;
      render();
    } else if (a === 'fact-edit') {
      state.editFact = el.dataset.point;
      render();
      document.querySelector(`[data-fact="${CSS.escape(el.dataset.point)}:mass"]`)?.select();
    } else if (a === 'fact-save') saveFact(el.dataset.point);
    else if (a === 'fact-cancel') {
      state.editFact = null;
      render();
    } else if (a === 'driver-truck') {
      state.driverTruck = Number(el.dataset.index);
      history.replaceState(null, '', `#driver/${state.plan?.trucks[state.driverTruck]?.id ?? 'M1'}`);
      render();
    } else if (a === 'open-driver') setView('driver');
    else if (a === 'photo-level') setPhotoLevel(el.dataset.point, el.dataset.level);
    else if (a === 'photo-open') openPhoto(el.dataset.photoId);
    else if (a === 'photo-sample') useSamplePhoto(el.dataset.point);
    else if (a === 'photo-close') closePhoto();
    else if (a === 'photo-fill') applyPhotoFill(Number(el.dataset.index), Number(el.dataset.fill));
    else if (a === 'undo') undo(el.dataset.point);
    else if (a === 'fleet') setFleet(Number(el.dataset.count));
    else if (a === 'add-point') addPoint();
    else if (a === 'remove-point') removePoint(Number(el.dataset.index));
    else if (a === 'reset') resetShift();
    else if (a === 'export') exportShift();
    else if (a === 'import') document.getElementById('import-file').click();
    else if (a === 'focus') document.querySelector(`[data-path="${CSS.escape(el.dataset.path)}"]`)?.focus();
    else if (a === 'open-check') openScenario(el.dataset.check);
    else if (a === 'open-shift') openExperimentShift(el.dataset.shift, el.dataset.run);
    else if (a === 'tour') startTour(tourApp);
  });
  let linked = null;
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('[data-point]');
    const id = el?.dataset.point ?? null;
    if (id !== linked) {
      linkPoint(linked, false);
      linkPoint(id, true);
      linked = id;
    }
    const t = e.target.closest('[data-tip]');
    if (t) {
      tip.textContent = t.dataset.tip;
      tip.classList.add('is-on');
    } else {
      tip.classList.remove('is-on');
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (tip.classList.contains('is-on')) {
      tip.style.left = `${Math.min(e.clientX + 14, window.innerWidth - 300)}px`;
      tip.style.top = `${e.clientY + 16}px`;
    }
  });
}

/* --------------------------------------------------------------- разделы */

function setView(view) {
  state.view = view;
  if (view === 'driver') {
    const id = state.plan?.trucks[state.driverTruck]?.id ?? 'M1';
    history.replaceState(null, '', `#driver/${id}`);
  } else {
    history.replaceState(null, '', view === 'console' ? location.pathname + location.search : `#${view}`);
  }
  render();
  window.scrollTo(0, 0);
}

/** #driver/M2 — водитель открывает свою машину по ссылке; #compare, #checks — разделы. */
function viewFromHash() {
  const [view, truck] = location.hash.replace(/^#/, '').split('/');
  if (!['driver', 'compare', 'checks'].includes(view)) return;
  state.view = view;
  if (view === 'driver' && truck) {
    const i = state.committed?.trucks.findIndex((t) => t.id.toUpperCase() === truck.toUpperCase()) ?? -1;
    if (i >= 0) state.driverTruck = i;
  }
}

/* --------------------------------------------------------------- сценарии */

// Тур «Пройти демо» (web/tour.js) открывает смену в диспетчерской с любого экрана.
const tourApp = {
  state,
  openShift(key, reason) {
    state.view = 'console';
    loadPreset(key, { reason });
  },
};

// Контрольные прогоны и смены эксперимента открываются прямо в диспетчерской.
window.__dispatch = { state, loadPreset, recalc, complete, undo, takePhoto, startTour: () => startTour(tourApp), setView, applyWhatIf, revertWhatIf, linkPoint, proposeVariant, toast };

function openScenario(checkKey) {
  const check = state.checks?.find((c) => c.key === checkKey);
  if (!check) return;
  document.activeElement?.blur?.();
  state.view = 'console';
  state.presetKey = check.preset;
  document.getElementById('preset').value = check.preset;
  discardPendingPhotos();
  state.draft = clone(check.state);
  state.draft.completed ??= [];
  state.committed = null;
  state.plan = null;
  state.log = [];
  recalc(`Контрольный прогон: ${check.title}`, { kind: 'load' });
}

function openExperimentShift(shiftKey, run) {
  const r = state.compare?.scenarios?.find((s) => s.shift === shiftKey && s.run === run);
  if (!r) return;
  state.view = 'console';
  state.presetKey = null;
  discardPendingPhotos();
  state.draft = clone(r.input);
  state.draft.source = `${r.title}. ${r.note ?? ''}`.trim();
  state.committed = null;
  state.plan = null;
  state.log = [];
  recalc(`Сценарий эксперимента ${r.id}`, { kind: 'load' });
}

/* --------------------------------------------------------------- хранение */

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ presetKey: state.presetKey, draft: state.draft, committed: state.committed, log: state.log, lastCalcAt: state.lastCalcAt }),
    );
  } catch {
    /* хранилище недоступно — работаем без него */
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!saved?.committed) return false;
    const checked = validateShift(saved.committed);
    if (!checked.ok) return false;
    state.presetKey = saved.presetKey;
    state.committed = checked.shift;
    state.draft = saved.draft ?? toDraft(checked.shift);
    state.log = saved.log ?? [];
    state.lastCalcAt = saved.lastCalcAt;
    state.plan = planShift(checked.shift, { algorithm: 'C' });
    state.explain = explainFor(checked.shift, state.plan);
    state.verification = verify(checked.shift, state.plan);
    refreshDirtyFlags();
    return true;
  } catch {
    return false;
  }
}

function refreshDirtyFlags() {
  const checked = validateShift(state.draft);
  state.errors = checked.errors;
  state.errorPaths = new Set(checked.errors.map((e) => e.path));
  state.changedPaths = changedPaths();
  state.pendingChanges = checked.ok ? describeChanges(state.committed, checked.shift).map((c) => c.text) : [];
  state.dirty = !checked.ok || state.changedPaths.size > 0;
}

/* --------------------------------------------------------------- старт */

async function start() {
  bindEvents();
  try {
    const def = await loadPresets();
    presetSelect();
    if (!restore()) {
      loadPreset(def);
    } else {
      if (state.presetKey) document.getElementById('preset').value = state.presetKey;
    }
    viewFromHash();
    render();
    window.addEventListener('hashchange', () => {
      viewFromHash();
      render();
    });
    // Смена изменена в другой вкладке (например, водитель отметил заезд в окне «Водитель»).
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY || state.dirty) return;
      const prev = state.plan;
      if (!restore()) return;
      state.prevPlan = prev;
      state.lastDiff = diffPlans(prev, state.plan);
      state.showDelta = Boolean(prev);
      markFlash();
      render();
      toast('Смена обновлена в другой вкладке: план пересчитан по сохранённым данным.');
    });
  } catch (err) {
    $view.innerHTML = `<div class="page"><div class="page-inner"><h1>Не удалось загрузить данные</h1>
      <p>Откройте приложение через локальный сервер: <code>npm start</code> → http://localhost:5173. ${esc(err.message)}</p></div></div>`;
  }
}

export { ALGORITHMS };
start();
