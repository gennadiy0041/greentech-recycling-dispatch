// Независимый эталон: полный перебор назначений.
//
// Сознательно НЕ импортирует ничего из src/core — своя арифметика, свой порядок
// критериев и своя проверка лимитов. Для каждой свободной точки перебираются
// все варианты: пропустить, отдать М1 или (если есть) М2 — всего 3^n (2^n для одной машины).
//
// Запуск: node experiments/bruteforce.js data/presets/two-trucks.json

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const U = (x) => Math.round(Number(x) * 100); // сотые доли кг / мин
const URGENT = 85;

function prepare(shift) {
  const doneIds = new Set((shift.completed ?? []).map((c) => c.pointId));
  const pointById = new Map(shift.points.map((p) => [p.id, p]));
  const trucks = shift.trucks.map((t) => {
    const done = (shift.completed ?? []).filter((c) => c.truckId === t.id);
    const doneMass = done.reduce((s, c) => s + U(c.mass ?? pointById.get(c.pointId).mass), 0);
    const doneTime = done.reduce((s, c) => s + U(c.time ?? pointById.get(c.pointId).time), 0);
    const doneUrgent = done.filter((c) => Number(c.fill ?? pointById.get(c.pointId).fill) >= URGENT).length;
    return { id: t.id, massCap: U(t.massLimit), timeCap: U(t.timeLimit), doneMass, doneTime, doneUrgent };
  });
  const free = shift.points
    .filter((p) => !doneIds.has(p.id))
    .map((p) => ({ id: p.id, mass: U(p.mass), time: U(p.time), urgent: Number(p.fill) >= URGENT ? 1 : 0 }));
  return { trucks, free };
}

/**
 * Перебирает все назначения и возвращает эталон:
 * лучшие (срочные, масса, время) по парку, число оптимальных назначений,
 * один из оптимальных планов и число допустимых вариантов.
 */
export function bruteForce(shift) {
  const { trucks, free } = prepare(shift);
  const k = trucks.length;
  const base = k + 1; // 0 — пропустить, 1..k — машина
  const n = free.length;
  const total = base ** n;
  const baseUrgent = trucks.reduce((s, t) => s + t.doneUrgent, 0);
  const baseMass = trucks.reduce((s, t) => s + t.doneMass, 0);
  const baseTime = trucks.reduce((s, t) => s + t.doneTime, 0);

  let best = null;
  let optimalCount = 0;
  let feasibleCount = 0;
  const digits = new Array(n).fill(0);

  for (let code = 0; code < total; code += 1) {
    // разложение номера варианта по основанию (k + 1)
    let c = code;
    for (let i = 0; i < n; i += 1) {
      digits[i] = c % base;
      c = Math.floor(c / base);
    }
    const mass = new Array(k).fill(0);
    const time = new Array(k).fill(0);
    let urgent = 0;
    for (let i = 0; i < n; i += 1) {
      const d = digits[i];
      if (d === 0) continue;
      mass[d - 1] += free[i].mass;
      time[d - 1] += free[i].time;
      urgent += free[i].urgent;
    }
    let ok = true;
    for (let t = 0; t < k; t += 1) {
      if (mass[t] === 0 && time[t] === 0) continue; // ничего не добавили — история не нарушает выполнимость
      if (trucks[t].doneMass + mass[t] > trucks[t].massCap || trucks[t].doneTime + time[t] > trucks[t].timeCap) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    feasibleCount += 1;
    const totalMass = mass.reduce((a, b) => a + b, 0);
    const totalTime = time.reduce((a, b) => a + b, 0);
    const key = [urgent, totalMass, -totalTime];
    const cmp = best === null ? 1 : cmpKey(key, best.key);
    if (cmp > 0) {
      best = { key, digits: [...digits] };
      optimalCount = 1;
    } else if (cmp === 0) {
      optimalCount += 1;
      // среди равных храним вариант с алфавитно первым списком ID (как правило кейса для одной машины)
      if (alphaLess(free, digits, best.digits)) best = { key, digits: [...digits] };
    }
  }

  const lists = trucks.map(() => []);
  best.digits.forEach((d, i) => {
    if (d > 0) lists[d - 1].push(free[i].id);
  });
  lists.forEach((l) => l.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));

  return {
    urgent: baseUrgent + best.key[0],
    mass: (baseMass + best.key[1]) / 100,
    time: (baseTime - best.key[2]) / 100,
    lists,
    optimalCount,
    feasibleCount,
    enumerated: total,
  };
}

function cmpKey(a, b) {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

function alphaLess(free, a, b) {
  const ids = (digits) =>
    free
      .filter((_, i) => digits[i] > 0)
      .map((p) => p.id)
      .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const la = ids(a);
  const lb = ids(b);
  for (let i = 0; i < Math.min(la.length, lb.length); i += 1) {
    if (la[i] !== lb[i]) return la[i] < lb[i];
  }
  if (la.length !== lb.length) return la.length < lb.length;
  // одинаковый общий список — сравниваем список первой машины
  const t1 = (digits) => free.filter((_, i) => digits[i] === 1).map((p) => p.id).sort().join(',');
  return t1(a) < t1(b);
}

/**
 * Независимая проверка любого плана: превышение лимитов, повторные назначения,
 * назначение уже выполненной или несуществующей точки.
 */
export function verifyPlan(shift, lists) {
  const { trucks } = prepare(shift);
  const pointById = new Map(shift.points.map((p) => [p.id, p]));
  const doneIds = new Set((shift.completed ?? []).map((c) => c.pointId));
  const seen = new Set();
  const violations = [];
  let duplicates = 0;
  lists.forEach((ids, t) => {
    let mass = 0;
    let time = 0;
    for (const id of ids) {
      if (seen.has(id) || doneIds.has(id)) {
        duplicates += 1;
        continue;
      }
      seen.add(id);
      const p = pointById.get(id);
      if (!p) {
        violations.push(`${trucks[t].id}: неизвестная точка ${id}`);
        continue;
      }
      mass += U(p.mass);
      time += U(p.time);
    }
    if (ids.length > 0) {
      if (trucks[t].doneMass + mass > trucks[t].massCap) {
        violations.push(`${trucks[t].id}: масса ${(trucks[t].doneMass + mass) / 100} > ${trucks[t].massCap / 100}`);
      }
      if (trucks[t].doneTime + time > trucks[t].timeCap) {
        violations.push(`${trucks[t].id}: время ${(trucks[t].doneTime + time) / 100} > ${trucks[t].timeCap / 100}`);
      }
    }
  });
  return { violations, duplicates };
}

// CLI
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  if (!file) {
    console.error('Использование: node experiments/bruteforce.js <смена.json>');
    process.exit(1);
  }
  const shift = JSON.parse(readFileSync(file, 'utf8'));
  console.log(JSON.stringify(bruteForce(shift), null, 2));
}
