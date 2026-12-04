// Планировщик смены: из проверенных условий собирает полный план —
// рейс каждой машины (выполненные + запланированные заезды), остатки лимитов,
// превышения, отложенные точки и то, какой лимит помешал их взять.

import { compareIds } from './compare.js';
import { isUrgent } from './model.js';
import { solveOptimal } from './solver.js';
import { solveGreedyById, solveSequential } from './baselines.js';
import { fromUnits, toUnits } from './units.js';

export const ALGORITHMS = {
  A: {
    key: 'A',
    title: 'По порядку ID',
    description: 'Точки по алфавиту ID; каждая уходит первой машине, у которой хватает обоих лимитов.',
    solve: solveGreedyById,
  },
  B: {
    key: 'B',
    title: 'Раздельно: М2, затем М1',
    description: 'Сначала лучший рейс второй машины, затем лучший рейс первой по оставшимся точкам.',
    solve: solveSequential,
  },
  C: {
    key: 'C',
    title: 'Совместная оптимизация',
    description: 'Оба рейса сразу: максимум срочных, затем массы, затем минимум суммарного времени.',
    solve: solveOptimal,
  },
};

const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
const byId = (a, b) => compareIds(a.id, b.id);

const pointView = (p) => ({
  id: p.id,
  name: p.name,
  material: p.material,
  fill: p.fill,
  mass: p.mass,
  time: p.time,
  urgent: isUrgent(p.fill),
});

/**
 * Состояние для оптимизации: свободные точки и остаток лимитов каждой машины
 * после уже выполненных заездов (остаток может быть отрицательным — превышение).
 */
export function prepareState(shift) {
  const completedIds = new Set(shift.completed.map((c) => c.pointId));
  const trucks = shift.trucks.map((t, index) => {
    const done = shift.completed
      .filter((c) => c.truckId === t.id)
      .map((c) => ({ ...c, urgent: isUrgent(c.fill) }));
    const doneMassU = done.reduce((s, c) => s + toUnits(c.mass), 0);
    const doneTimeU = done.reduce((s, c) => s + toUnits(c.time), 0);
    return {
      ...t,
      index,
      done,
      doneMassU,
      doneTimeU,
      limitMassU: toUnits(t.massLimit),
      limitTimeU: toUnits(t.timeLimit),
    };
  });
  const free = shift.points.filter((p) => !completedIds.has(p.id));
  const items = free.map((p) => ({
    id: p.id,
    urgent: isUrgent(p.fill),
    mass: toUnits(p.mass),
    time: toUnits(p.time),
  }));
  const caps = trucks.map((t) => ({ mass: t.limitMassU - t.doneMassU, time: t.limitTimeU - t.doneTimeU }));
  return { trucks, free, items, caps };
}

export function planShift(shift, { algorithm = 'C' } = {}) {
  const algo = ALGORITHMS[algorithm];
  if (!algo) throw new Error(`Неизвестный режим ${algorithm}`);
  const state = prepareState(shift);
  const started = now();
  const raw = algo.solve(state.items, state.caps);
  const elapsedMs = now() - started;
  return assemblePlan(shift, state, raw, { algorithm, elapsedMs });
}

export function assemblePlan(shift, state, raw, { algorithm, elapsedMs = 0 }) {
  const pointById = new Map(shift.points.map((p) => [p.id, p]));
  const assigned = new Map();
  raw.lists.forEach((ids, t) => ids.forEach((id) => assigned.set(id, t)));

  const trucks = state.trucks.map((t, ti) => {
    const planned = (raw.lists[ti] ?? []).map((id) => pointView(pointById.get(id))).sort(byId);
    const plannedMassU = planned.reduce((s, p) => s + toUnits(p.mass), 0);
    const plannedTimeU = planned.reduce((s, p) => s + toUnits(p.time), 0);
    const usedMassU = t.doneMassU + plannedMassU;
    const usedTimeU = t.doneTimeU + plannedTimeU;
    const completed = t.done
      .map((c) => ({
        id: c.pointId,
        name: c.name,
        material: c.material,
        fill: c.fill,
        mass: c.mass,
        time: c.time,
        planMass: c.planMass ?? c.mass,
        planTime: c.planTime ?? c.time,
        urgent: c.urgent,
        at: c.at,
        ...(c.photo ? { photo: c.photo } : {}),
      }))
      .sort(byId);
    return {
      id: t.id,
      name: t.name,
      index: ti,
      massLimit: t.massLimit,
      timeLimit: t.timeLimit,
      completed,
      planned,
      completedMass: fromUnits(t.doneMassU),
      completedTime: fromUnits(t.doneTimeU),
      plannedMass: fromUnits(plannedMassU),
      plannedTime: fromUnits(plannedTimeU),
      usedMass: fromUnits(usedMassU),
      usedTime: fromUnits(usedTimeU),
      remainingMass: fromUnits(t.limitMassU - usedMassU),
      remainingTime: fromUnits(t.limitTimeU - usedTimeU),
      overflowMass: fromUnits(Math.max(0, t.doneMassU - t.limitMassU)),
      overflowTime: fromUnits(Math.max(0, t.doneTimeU - t.limitTimeU)),
      // Новый лимит ниже уже израсходованного: показываем превышение и запрещаем новые заезды.
      locked: t.doneMassU > t.limitMassU || t.doneTimeU > t.limitTimeU,
      urgent: completed.filter((c) => c.urgent).length + planned.filter((p) => p.urgent).length,
      remU: { mass: t.limitMassU - usedMassU, time: t.limitTimeU - usedTimeU },
    };
  });

  // Отложенные точки: для каждой — какой лимит какой машины не даёт добавить её в готовый план.
  const deferred = state.free
    .filter((p) => !assigned.has(p.id))
    .sort(byId)
    .map((p) => {
      const massU = toUnits(p.mass);
      const timeU = toUnits(p.time);
      const blockers = trucks.map((tp) => {
        const massShortU = Math.max(0, massU - tp.remU.mass);
        const timeShortU = Math.max(0, timeU - tp.remU.time);
        return {
          truckId: tp.id,
          truckName: tp.name,
          locked: tp.locked,
          freeMass: fromUnits(tp.remU.mass),
          freeTime: fromUnits(tp.remU.time),
          massShort: fromUnits(massShortU),
          timeShort: fromUnits(timeShortU),
          fits: !tp.locked && massShortU === 0 && timeShortU === 0,
        };
      });
      // «Что изменить, чтобы забрать»: машина, которой не хватает меньше всего
      // (доли от её лимитов), и точный дефицит относительно её остатка в готовом плане.
      const open = blockers
        .map((b, i) => ({ ...b, index: i, score: b.massShort / Math.max(1, trucks[i].massLimit) + b.timeShort / Math.max(1, trucks[i].timeLimit) }))
        .filter((b) => !b.locked);
      open.sort((a, b) => a.score - b.score || a.index - b.index);
      const fix = open[0]
        ? { truckId: open[0].truckId, index: open[0].index, massShort: open[0].massShort, timeShort: open[0].timeShort }
        : null;
      return { ...pointView(p), blockers, fix };
    });

  const plannedPoints = trucks.reduce((s, t) => s + t.planned.length, 0);
  const completedPoints = trucks.reduce((s, t) => s + t.completed.length, 0);
  const totals = {
    urgent: trucks.reduce((s, t) => s + t.urgent, 0),
    mass: fromUnits(trucks.reduce((s, t) => s + toUnits(t.usedMass), 0)),
    time: fromUnits(trucks.reduce((s, t) => s + toUnits(t.usedTime), 0)),
    points: plannedPoints + completedPoints,
    plannedPoints,
    completedPoints,
    urgentInShift: shift.points.filter((p) => isUrgent(p.fill)).length,
    pointsInShift: shift.points.length,
  };

  return {
    algorithm,
    trucks,
    deferred,
    totals,
    // Нет ни одного нового заезда, хотя свободные точки есть.
    noFeasibleVisits: plannedPoints === 0 && state.free.length > 0,
    stats: { elapsedMs, nodes: raw.nodes ?? 0, freePoints: state.items.length, exact: raw.exact !== false },
    raw: { urgent: raw.urgent, mass: raw.mass, time: raw.time, lists: raw.lists },
  };
}
