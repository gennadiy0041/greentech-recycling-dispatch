// Операции диспетчера над сменой. Функции чистые: возвращают новую смену,
// исходную не меняют — так проще хранить историю и откатывать изменения.

import { compareIds } from './compare.js';

const clone = (shift) => JSON.parse(JSON.stringify(shift));

/** Отметить заезд выполненным: фиксируем фактические груз и время на момент отметки. */
export function markCompleted(shift, pointId, truckId, at = new Date().toISOString()) {
  const next = clone(shift);
  const point = next.points.find((p) => p.id === pointId);
  if (!point) throw new Error(`Точка ${pointId} не найдена`);
  if (!next.trucks.some((t) => t.id === truckId)) throw new Error(`Машина ${truckId} не найдена`);
  if (next.completed.some((c) => c.pointId === pointId)) throw new Error(`Точка ${pointId} уже выполнена`);
  next.completed.push({
    pointId,
    truckId,
    name: point.name,
    material: point.material,
    fill: point.fill,
    mass: point.mass,
    time: point.time,
    at,
  });
  next.completed.sort((a, b) => compareIds(a.pointId, b.pointId));
  return next;
}

export function undoCompleted(shift, pointId) {
  const next = clone(shift);
  next.completed = next.completed.filter((c) => c.pointId !== pointId);
  return next;
}

export function setTruckLimit(shift, truckId, field, value) {
  const next = clone(shift);
  const truck = next.trucks.find((t) => t.id === truckId);
  if (!truck) throw new Error(`Машина ${truckId} не найдена`);
  truck[field] = value;
  return next;
}

/** Сводка условий для журнала: «исходные условия рядом с результатом». */
export function conditionsOf(shift) {
  return {
    trucks: shift.trucks.map((t) => ({ id: t.id, name: t.name, massLimit: t.massLimit, timeLimit: t.timeLimit })),
    points: shift.points.map((p) => ({ ...p })),
    completed: shift.completed.map((c) => ({ ...c })),
  };
}

/** Разница двух планов по машинам: что добавлено, что снято. */
export function diffPlans(prev, next) {
  if (!prev) return null;
  // Точка, ставшая выполненной, не «снята» с плана — она перешла в историю.
  const nowDone = new Set(next.trucks.flatMap((t) => t.completed.map((c) => c.id)));
  const changes = next.trucks.map((t, i) => {
    const before = new Set((prev.trucks[i]?.planned ?? []).map((p) => p.id));
    const after = new Set(t.planned.map((p) => p.id));
    return {
      truckId: t.id,
      truckName: t.name,
      added: [...after].filter((id) => !before.has(id)).sort(compareIds),
      removed: [...before].filter((id) => !after.has(id) && !nowDone.has(id)).sort(compareIds),
      completed: [...before].filter((id) => nowDone.has(id)).sort(compareIds),
    };
  });
  const d = (a, b) => Math.round((a - b) * 100) / 100;
  return {
    trucks: changes,
    changed: changes.some((c) => c.added.length || c.removed.length),
    delta: {
      urgent: next.totals.urgent - prev.totals.urgent,
      mass: d(next.totals.mass, prev.totals.mass),
      time: d(next.totals.time, prev.totals.time),
    },
  };
}
