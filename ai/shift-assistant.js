// ИИ-диспетчер для интерфейсов смены: что ИИ видит (снимок экрана) и что умеет делать (инструменты).
// Все расчёты — то же точное ядро src/core, что и у приложения: ИИ не считает «в уме», а вызывает ядро.
// Интерфейс передаёт «мост» (bridge) к своему состоянию и действиям — см. obhod/ai-assistant.js и web/ai-assistant.js.

import { mountAssistant } from './panel.js';
import { validateShift } from '../src/core/model.js';
import { planShift } from '../src/core/planner.js';
import { describeBlockers, explainModeGap, whyNotMoreUrgent } from '../src/core/explain.js';
import { diffPlans } from '../src/core/session.js';

let app = null; // мост к интерфейсу
const S = () => app.state();
const clone = (x) => JSON.parse(JSON.stringify(x));
const r2 = (v) => Math.round(v * 100) / 100;
const label = (i) => `М${i + 1}`;

let SCREENS = {};

// Модель может написать ID кириллицей (Е вместо E, М1 вместо M1) — сравниваем по латинскому написанию.
const LAT = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y' };
const norm = (s) =>
  String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/[А-ЯЁ]/g, (c) => LAT[c] ?? c);

function needPlan() {
  const s = S();
  if (!s.plan || !s.committed) throw new Error('План ещё не рассчитан');
  return s;
}

function pointOf(shift, id) {
  const p = shift.points.find((x) => norm(x.id) === norm(id));
  if (!p) throw new Error(`Площадки «${id}» нет в смене. Есть: ${shift.points.map((x) => x.id).join(', ')}`);
  return p;
}

function truckIndex(shift, value) {
  const v = norm(value);
  let i = shift.trucks.findIndex((t) => norm(t.id) === v);
  if (i < 0) {
    const d = /(\d+)/.exec(v);
    if (d) i = Number(d[1]) - 1;
  }
  if (!(i >= 0 && i < shift.trucks.length)) throw new Error(`Машины «${value}» нет. В парке: ${shift.trucks.map((_, k) => label(k)).join(', ')}`);
  return i;
}

/* ------------------------------------------------------------ снимок экрана для ИИ */

function planView(shift, plan) {
  const status = new Map();
  plan.trucks.forEach((t, i) => {
    t.planned.forEach((p) => status.set(p.id, `в рейсе ${label(i)}`));
    t.completed.forEach((c) => status.set(c.id, `вывезено ${label(i)}`));
  });
  plan.deferred.forEach((d) => status.set(d.id, 'отложена'));
  return {
    trucks: plan.trucks.map((t, i) => ({
      truck: label(i),
      limit_mass_kg: t.massLimit,
      limit_time_min: t.timeLimit,
      used_mass_kg: t.usedMass,
      used_time_min: t.usedTime,
      free_mass_kg: t.remainingMass,
      free_time_min: t.remainingTime,
      locked: t.locked || undefined,
      planned: t.planned.map((p) => p.id),
      done: t.completed.map((c) => c.id),
    })),
    points: shift.points.map((p) => ({
      id: p.id,
      name: p.name,
      material: p.material,
      fill_pct: p.fill,
      mass_kg: p.mass,
      time_min: p.time,
      urgent: p.fill >= 85 || undefined,
      status: status.get(p.id),
    })),
    totals: {
      urgent_taken: plan.totals.urgent,
      urgent_in_shift: plan.totals.urgentInShift,
      mass_kg: plan.totals.mass,
      time_min: plan.totals.time,
      points_taken: plan.totals.points,
      points_in_shift: plan.totals.pointsInShift,
    },
    deferred: plan.deferred.map((d) => ({
      id: d.id,
      urgent: d.urgent || undefined,
      why: describeBlockers(d),
      fix: d.fix ? `${label(d.fix.index)}: ${d.fix.massShort > 0 ? `+${d.fix.massShort} кг ` : ''}${d.fix.timeShort > 0 ? `+${d.fix.timeShort} мин` : ''}`.trim() : 'нет машины без блокировки',
    })),
  };
}

function snapshot() {
  const s = S();
  const route = app.route();
  if (!s.plan || !s.committed) return { screen: route, note: 'смена загружается' };
  const preset = s.presets.find((p) => p.key === s.presetKey);
  const view = planView(s.committed, s.plan);
  return {
    screen: `${route} (${SCREENS[route] ?? route})`,
    shift: s.customTitle ?? preset?.title ?? s.committed.name,
    shifts_available: s.presets.map((p) => ({ key: p.key, title: p.title })),
    ...view,
    exact_check: s.verification ? (s.verification.ok ? `совпадает с полным перебором (${s.verification.enumerated} вариантов)` : 'расхождение с перебором!') : 'перебор не запускался (большая смена)',
    selected_point: s.selected ?? undefined,
    open_truck: route === 'routes' ? label(s.routeTruck ?? 0) : route === 'driver' ? label(s.driverTruck ?? 0) : undefined,
    variant_open: s.whatIf
      ? {
          title: s.whatIf.title,
          urgent: `${s.plan.totals.urgent} → ${s.whatIf.plan.totals.urgent}`,
          mass_kg: `${s.plan.totals.mass} → ${s.whatIf.plan.totals.mass}`,
          time_min: `${s.plan.totals.time} → ${s.whatIf.plan.totals.time}`,
        }
      : undefined,
    unsaved_edits: s.dirty && s.pendingChanges.length ? s.pendingChanges : undefined,
    input_errors: s.errors.length ? s.errors.slice(0, 5).map((e) => e.message) : undefined,
    driver_reports: s.problems?.length ? s.problems.slice(-5).map((p) => `${label(p.truck)}: ${p.text}${p.pointId ? ` (${p.pointId})` : ''}`) : undefined,
  };
}

/* ------------------------------------------------------------ изменения «что если» */

function applyChanges(base, changes) {
  const shift = clone(base);
  const applied = [];
  for (const c of changes ?? []) {
    if (c.kind === 'truck') {
      const i = truckIndex(shift, c.truck ?? 'M1');
      const t = shift.trucks[i];
      const before = { m: t.massLimit, t: t.timeLimit };
      if (c.mass_limit !== undefined) t.massLimit = c.mass_limit;
      if (c.time_limit !== undefined) t.timeLimit = c.time_limit;
      if (c.mass_delta) t.massLimit += c.mass_delta;
      if (c.time_delta) t.timeLimit += c.time_delta;
      t.massLimit = Math.max(0, r2(t.massLimit));
      t.timeLimit = Math.max(0, r2(t.timeLimit));
      if (t.massLimit !== before.m) applied.push(`${label(i)}: масса ${before.m} → ${t.massLimit} кг`);
      if (t.timeLimit !== before.t) applied.push(`${label(i)}: время ${before.t} → ${t.timeLimit} мин`);
    } else if (c.kind === 'point') {
      const p = pointOf(shift, c.point_id);
      for (const [key, unit, word] of [
        ['fill', '%', 'заполнение'],
        ['mass', 'кг', 'партия'],
        ['time', 'мин', 'заезд'],
      ]) {
        if (c[key] !== undefined && c[key] !== p[key]) {
          applied.push(`${p.id}: ${word} ${p[key]} → ${c[key]} ${unit}`);
          p[key] = c[key];
        }
      }
    } else if (c.kind === 'remove_point') {
      const p = pointOf(shift, c.point_id);
      if (shift.completed.some((x) => x.pointId === p.id)) throw new Error(`${p.id} уже вывезена — её нельзя убрать из смены`);
      shift.points = shift.points.filter((x) => x !== p);
      applied.push(`убрана площадка ${p.id}`);
    } else if (c.kind === 'fleet') {
      if (c.count === 1 && shift.trucks.length === 2) {
        if (shift.completed.some((x) => x.truckId === shift.trucks[1].id)) throw new Error('У М2 есть подтверждённые вывозы — её нельзя убрать');
        shift.trucks = [shift.trucks[0]];
        applied.push('парк: одна машина');
      } else if (c.count === 2 && shift.trucks.length === 1) {
        shift.trucks.push({ id: 'M2', name: 'Машина 2', massLimit: 45, timeLimit: 35 });
        applied.push('парк: добавлена М2 (45 кг / 35 мин)');
      }
    } else {
      throw new Error(`Неизвестный вид изменения: ${c.kind}`);
    }
  }
  const checked = validateShift(shift);
  if (!checked.ok) throw new Error(`Вариант некорректен: ${checked.errors.map((e) => e.message).join('; ')}`);
  return { shift: checked.shift, applied };
}

function variantSummary(s, shift, plan, applied) {
  const diff = diffPlans(s.plan, plan);
  const view = planView(shift, plan);
  const fl = diff?.fleet ?? {};
  const t = s.plan.totals;
  const v = plan.totals;
  return {
    changes: applied,
    current_totals: { urgent: t.urgent, mass_kg: t.mass, time_min: t.time, points: t.points },
    variant_totals: { urgent: v.urgent, mass_kg: v.mass, time_min: v.time, points: v.points },
    trucks: view.trucks,
    deferred: view.deferred,
    plan_changes: {
      added: fl.added?.length ? fl.added : undefined,
      dropped: fl.dropped?.length ? fl.dropped : undefined,
      moved: fl.moved?.length ? fl.moved.map((m) => `${m.id}: ${label(m.from)} → ${label(m.to)}`) : undefined,
    },
    note: `срочных ${t.urgent}→${v.urgent} · ${t.mass}→${v.mass} кг`,
  };
}

/* ------------------------------------------------------------ инструменты */

const tools = {
  async navigate({ screen, truck }) {
    if (!SCREENS[screen]) throw new Error(`Нет экрана ${screen}. Есть: ${Object.keys(SCREENS).join(', ')}`);
    const s = S();
    const i = truck && s.committed ? truckIndex(s.committed, truck) : null;
    app.go(screen, i);
    return { ok: true, opened: SCREENS[screen] };
  },

  async show_point({ point_id }) {
    const s = needPlan();
    const p = pointOf(s.committed, point_id);
    const where = app.showPoint(p.id);
    return { ok: true, shown: p.id, name: p.name, where };
  },

  async explain_point({ point_id }) {
    const s = needPlan();
    const p = pointOf(s.committed, point_id);
    const base = { id: p.id, name: p.name, material: p.material, fill_pct: p.fill, mass_kg: p.mass, time_min: p.time, urgent: p.fill >= 85 };
    for (const [i, t] of s.plan.trucks.entries()) {
      if (t.completed.some((c) => c.id === p.id)) return { ...base, status: `уже вывезена ${label(i)}` };
      if (t.planned.some((x) => x.id === p.id)) {
        const other = s.plan.trucks
          .map((o, k) => ({ o, k }))
          .filter(({ k }) => k !== i)
          .map(({ o, k }) => `${label(k)}: свободно ${o.remainingMass} кг и ${o.remainingTime} мин`);
        return {
          ...base,
          status: `в рейсе ${label(i)}`,
          truck_after_plan: `${label(i)}: использовано ${t.usedMass} из ${t.massLimit} кг, ${t.usedTime} из ${t.timeLimit} мин`,
          other_trucks: other,
          rule: 'план выбирает максимум срочных, затем максимум массы, затем минимум времени — по всем допустимым вариантам сразу',
        };
      }
    }
    const d = s.plan.deferred.find((x) => x.id === p.id);
    return {
      ...base,
      status: 'отложена — не вошла в план',
      per_truck: d.blockers.map((b, i) => ({
        truck: label(i),
        locked: b.locked || undefined,
        free_mass_kg: b.freeMass,
        free_time_min: b.freeTime,
        mass_short_kg: b.massShort || undefined,
        time_short_min: b.timeShort || undefined,
        fits_in_remaining: b.fits,
      })),
      explanation: describeBlockers(d),
      minimal_fix: d.fix ? { truck: label(d.fix.index), add_mass_kg: d.fix.massShort, add_time_min: d.fix.timeShort } : null,
      hint: 'остаток считается после уже выбранного плана; чтобы проверить, что изменится в целом, вызови simulate',
    };
  },

  async why_not_more_urgent() {
    const s = needPlan();
    const more = whyNotMoreUrgent(s.committed, s.plan);
    const funnel = s.explain?.funnel;
    return {
      urgent_in_plan: s.plan.totals.urgent,
      urgent_in_shift: s.plan.totals.urgentInShift,
      all_urgent_taken: more.allUrgentPlanned,
      tried_sets_of_size: more.target,
      sets_checked: more.checked,
      best_attempts: (more.sets ?? []).map((set) => ({
        urgent_points: set.ids,
        feasible: set.feasible,
        best_split: set.split.map((x) => ({
          truck: x.truckName,
          points: x.ids,
          needs: `${x.mass} кг / ${x.time} мин`,
          free: `${x.freeMass} кг / ${x.freeTime} мин`,
          over: x.overMass || x.overTime ? `превышение ${x.overMass} кг, ${x.overTime} мин` : 'без превышения',
        })),
      })),
      funnel: funnel ? funnel.stages.map((st) => `${st.label}: ${st.count} вариантов${st.value !== null ? ` (значение ${st.value})` : ''}`) : undefined,
      nearest_alternatives: funnel
        ? funnel.alternatives.slice(0, 4).map((a) => ({
            trips: a.lists.map((l, i) => `${label(i)}: ${l.join('+') || '—'}`).join('; '),
            urgent: a.urgent,
            mass_kg: a.mass,
            time_min: a.time,
            chosen: a.chosen || undefined,
            lost_on: a.lostOn ?? undefined,
          }))
        : undefined,
      exact_check: s.verification?.ok ? `план совпал с полным перебором ${s.verification.enumerated} вариантов` : undefined,
    };
  },

  async simulate({ changes }) {
    const s = needPlan();
    const { shift, applied } = applyChanges(s.committed, changes);
    const plan = planShift(shift, { algorithm: 'C' });
    return variantSummary(s, shift, plan, applied);
  },

  async propose_variant({ changes, title }) {
    const s = needPlan();
    if (s.dirty && !s.whatIf) throw new Error('У диспетчера есть непересчитанные правки — сначала пусть нажмёт «Пересчитать» или вернёт данные');
    const { shift, applied } = applyChanges(s.committed, changes);
    const w = app.proposeVariant(shift, title || applied.join('; '));
    if (!w) throw new Error('Вариант не открылся');
    const out = variantSummary(s, w.shift, w.plan, applied);
    out.shown = app.variantHint;
    return out;
  },

  async decide_variant({ decision }) {
    const s = S();
    if (!s.whatIf) throw new Error('Сейчас нет открытого варианта');
    const title = s.whatIf.title;
    if (decision === 'apply') app.applyWhatIf();
    else app.revertWhatIf();
    return { ok: true, decision, variant: title, totals_now: { urgent: s.plan.totals.urgent, mass_kg: s.plan.totals.mass, time_min: s.plan.totals.time } };
  },

  async compare_modes() {
    const s = needPlan();
    const plans = Object.fromEntries(['A', 'B', 'C'].map((k) => [k, planShift(s.committed, { algorithm: k })]));
    const titles = { A: 'A · по порядку ID', B: 'B · раздельно: М2, затем М1', C: 'C · совместная оптимизация' };
    const gap = s.committed.trucks.length > 1 ? explainModeGap(s.committed, plans.B, plans.C) : null;
    return {
      modes: Object.entries(plans).map(([k, p]) => ({
        mode: titles[k],
        urgent: p.totals.urgent,
        mass_kg: p.totals.mass,
        time_min: p.totals.time,
        trips: p.trucks.map((t, i) => `${label(i)}: ${t.planned.map((x) => x.id).join('+') || '—'}`).join('; '),
      })),
      why_B_loses: gap ? gap.lines : 'на этой смене раздельный план не хуже совместного',
      where_in_app: app.modesHint,
      note: `C: ${plans.C.totals.urgent} сроч. · B: ${plans.B.totals.urgent} · A: ${plans.A.totals.urgent}`,
    };
  },

  async load_shift({ key }) {
    const s = S();
    const preset = s.presets.find((p) => p.key === key) ?? s.presets.find((p) => p.title.toLowerCase().includes(String(key).toLowerCase()));
    if (!preset) throw new Error(`Нет смены «${key}». Есть: ${s.presets.map((p) => p.key).join(', ')}`);
    app.loadPreset(preset.key);
    return { ok: true, opened: preset.title };
  },
};

/* ------------------------------------------------------------ подписи шагов и подсказки */

function describeChanges(changes) {
  return (changes ?? [])
    .map((c) => {
      if (c.kind === 'truck') {
        const t = String(c.truck ?? '').replace(/^M/i, 'М');
        const parts = [];
        if (c.time_delta) parts.push(`${c.time_delta > 0 ? '+' : '−'}${Math.abs(c.time_delta)} мин`);
        if (c.mass_delta) parts.push(`${c.mass_delta > 0 ? '+' : '−'}${Math.abs(c.mass_delta)} кг`);
        if (c.time_limit !== undefined) parts.push(`${c.time_limit} мин`);
        if (c.mass_limit !== undefined) parts.push(`${c.mass_limit} кг`);
        return `${t} ${parts.join(', ')}`;
      }
      if (c.kind === 'point') return `${c.point_id}: ${[c.fill !== undefined ? `${c.fill} %` : '', c.mass !== undefined ? `${c.mass} кг` : '', c.time !== undefined ? `${c.time} мин` : ''].filter(Boolean).join(', ')}`;
      if (c.kind === 'remove_point') return `без ${c.point_id}`;
      if (c.kind === 'fleet') return `${c.count} ${c.count === 1 ? 'машина' : 'машины'}`;
      return c.kind;
    })
    .join('; ');
}

function toolLabel(name, input = {}) {
  switch (name) {
    case 'navigate':
      return `Открываю «${SCREENS[input.screen] ?? input.screen}»${input.truck ? ` · ${String(input.truck).replace(/^M/i, 'М')}` : ''}`;
    case 'show_point':
      return `Показываю площадку ${input.point_id ?? ''} на карте`;
    case 'explain_point':
      return `Разбираю площадку ${input.point_id ?? ''}`;
    case 'why_not_more_urgent':
      return 'Проверяю перебором: можно ли взять ещё срочную';
    case 'simulate':
      return `Считаю «что если»: ${describeChanges(input.changes)}`;
    case 'propose_variant':
      return `Открываю вариант: ${input.title ?? describeChanges(input.changes)}`;
    case 'decide_variant':
      return input.decision === 'apply' ? 'Применяю вариант' : 'Возвращаю текущий план';
    case 'compare_modes':
      return 'Сравниваю режимы A · B · C';
    case 'load_shift':
      return `Открываю смену «${S().presets?.find((p) => p.key === input.key)?.title ?? input.key ?? ''}»`;
    default:
      return name;
  }
}

function suggestions() {
  const s = S();
  const plan = s.plan;
  if (!plan) return ['Что ты умеешь?'];
  const out = [];
  if (s.whatIf) out.push('Стоит ли применять этот вариант?');
  if (s.problems?.length) out.push('Водитель сообщил о проблеме — что делать?');
  if (s.errors.length) out.push('Что не так с введёнными данными?');
  const urgent = plan.deferred.find((d) => d.urgent);
  if (urgent) out.push(`Почему ${urgent.id} не в плане и как её забрать?`);
  if (plan.trucks.some((t) => t.locked)) out.push('Почему машина заблокирована?');
  const calm = [...s.committed.points].filter((p) => p.fill < 85).sort((a, b) => b.fill - a.fill)[0];
  const byRoute = app.suggestions({ last: label(plan.trucks.length - 1), calm })[app.route()] ?? [];
  out.push(...byRoute, 'Где поменять лимиты машин?');
  return [...new Set(out)].slice(0, 4);
}

/**
 * bridge: {
 *   app, screens: {key: 'Название'}, state(), route(),
 *   go(screen, truckIndex|null), showPoint(id) → строка «где показано»,
 *   proposeVariant(shift, title) → whatIf, applyWhatIf(), revertWhatIf(), loadPreset(key),
 *   variantHint, modesHint, suggestions({ last, calm }) → { [route]: [вопросы] }
 * }
 */
export function mountShiftAssistant(bridge) {
  app = bridge;
  SCREENS = bridge.screens;
  return mountAssistant({ app: bridge.app, snapshot, tools, toolLabel, suggestions });
}
