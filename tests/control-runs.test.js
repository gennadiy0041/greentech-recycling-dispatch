// Контрольные прогоны из задания GreenTech (стр. 11–14). Каждый тест — строка таблицы
// «Действия жюри → Ожидаемый результат» с точными числами из документа.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseShift,
  planShift,
  markCompleted,
  setTruckLimit,
  whyNotMoreUrgent,
  decisionFunnel,
} from '../src/core/index.js';
import { bruteForce } from '../experiments/bruteforce.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/presets/${name}.json`, import.meta.url), 'utf8'));
const plan = (input, algorithm = 'C') => planShift(parseShift(input), { algorithm });
const ids = (truckPlan) => truckPlan.planned.map((p) => p.id);
const withLimits = (input, truckId, massLimit, timeLimit) => {
  let s = setTruckLimit(input, truckId, 'massLimit', massLimit);
  s = setTruckLimit(s, truckId, 'timeLimit', timeLimit);
  return s;
};

test('стр. 12, прогон 1: лимиты 50 кг / 35 мин → A+B, 2 срочные, 50 кг, 35 мин; C не входит ни по весу, ни по времени', () => {
  const p = plan(load('control-one-truck'));
  assert.deepEqual(ids(p.trucks[0]), ['A', 'B']);
  assert.equal(p.totals.urgent, 2);
  assert.equal(p.totals.mass, 50);
  assert.equal(p.totals.time, 35);
  assert.equal(p.trucks[0].remainingMass, 0);
  assert.equal(p.trucks[0].remainingTime, 0);
  const c = p.deferred.find((d) => d.id === 'C');
  assert.ok(c.urgent);
  assert.ok(c.blockers[0].massShort > 0, 'C не помещается по массе');
  assert.ok(c.blockers[0].timeShort > 0, 'C не помещается по времени');
});

test('стр. 12, прогон 2: 50 кг / 30 мин → A+D, 1 срочная, 40 кг, 25 мин; A+C превышает лимит массы', () => {
  const p = plan(withLimits(load('control-one-truck'), 'M1', 50, 30));
  assert.deepEqual(ids(p.trucks[0]), ['A', 'D']);
  assert.equal(p.totals.urgent, 1);
  assert.equal(p.totals.mass, 40);
  assert.equal(p.totals.time, 25);
  const shift = parseShift(withLimits(load('control-one-truck'), 'M1', 50, 30));
  const why = whyNotMoreUrgent(shift, p, { top: 5 });
  const ac = why.sets.find((s) => s.ids.join('+') === 'A+C');
  assert.ok(ac, 'среди альтернатив с двумя срочными есть A+C');
  assert.equal(ac.feasible, false);
  assert.equal(ac.split[0].overMass, 5, 'A+C: 55 кг при лимите 50 — превышение 5 кг');
  assert.equal(ac.split[0].overTime, 0, 'по времени A+C укладывается (30 мин)');
});

test('стр. 12, прогон 3: лимит времени 9 мин → нет доступных заездов, итоги равны нулю', () => {
  const p = plan(withLimits(load('control-one-truck'), 'M1', 50, 9));
  assert.deepEqual(ids(p.trucks[0]), []);
  assert.equal(p.noFeasibleVisits, true);
  assert.deepEqual([p.totals.urgent, p.totals.mass, p.totals.time], [0, 0, 0]);
  // каждая точка отложена, у каждой мешает время
  assert.equal(p.deferred.length, 4);
  for (const d of p.deferred) assert.ok(d.blockers[0].timeShort > 0);
});

test('стр. 12, прогон 4: A+B → A выполнена → 30 мин даёт A+D; лимит 25 кг → превышение 5 кг, новых точек нет', () => {
  let shift = load('control-one-truck');
  const first = plan(shift);
  assert.deepEqual(ids(first.trucks[0]), ['A', 'B']);

  shift = markCompleted(shift, 'A', 'M1', '2026-12-05T10:00:00+05:00');
  shift = withLimits(shift, 'M1', 50, 30);
  const afterTime = plan(shift);
  const m1 = afterTime.trucks[0];
  assert.equal(m1.completedMass, 30);
  assert.equal(m1.completedTime, 15);
  // после A остаётся 20 кг и 15 мин; из новых заездов подходит только D
  assert.equal(m1.massLimit - m1.completedMass, 20);
  assert.equal(m1.timeLimit - m1.completedTime, 15);
  assert.deepEqual(ids(m1), ['D']);
  assert.equal(afterTime.totals.mass, 40);
  assert.equal(afterTime.totals.time, 25);
  assert.deepEqual(m1.completed.map((c) => c.id), ['A'], 'выполненный заезд остаётся в плане');

  shift = withLimits(shift, 'M1', 25, 30);
  const afterMass = plan(shift);
  const m1b = afterMass.trucks[0];
  assert.equal(m1b.locked, true);
  assert.equal(m1b.overflowMass, 5, '30 кг уже загружено при лимите 25');
  assert.deepEqual(ids(m1b), [], 'новые точки не добавляются');
  assert.deepEqual(m1b.completed.map((c) => c.id), ['A']);
  assert.equal(afterMass.totals.mass, 30);
});

test('стр. 12, эксперимент: 45 кг / 35 мин — базовый порядок A,B,C,D даёт A+D (1 срочная), улучшенный — B+C (2 срочные)', () => {
  const input = load('challenge-45-35');
  const base = plan(input, 'A');
  const best = plan(input, 'C');
  assert.deepEqual(ids(base.trucks[0]), ['A', 'D']);
  assert.equal(base.totals.urgent, 1);
  assert.deepEqual(ids(best.trucks[0]), ['B', 'C']);
  assert.equal(best.totals.urgent, 2);
  assert.equal(best.totals.mass, 45);
  assert.equal(best.totals.time, 35);
});

test('стр. 12, эксперимент: смена, где оба способа равны — 50 кг / 35 мин (оба дают A+B)', () => {
  const input = load('control-one-truck');
  assert.deepEqual(ids(plan(input, 'A').trucks[0]), ['A', 'B']);
  assert.deepEqual(ids(plan(input, 'C').trucks[0]), ['A', 'B']);
});

test('стр. 13, контрольная смена: М1 (30/20) забирает A, М2 (45/35) — B и C; 3 срочные, 75 кг', () => {
  const p = plan(load('control-two-trucks'));
  const [m1, m2] = p.trucks;
  assert.deepEqual(ids(m1), ['A']);
  assert.deepEqual(ids(m2), ['B', 'C']);
  assert.equal(p.totals.urgent, 3);
  assert.equal(p.totals.mass, 75);
  assert.deepEqual([m1.usedMass, m1.usedTime], [30, 15]);
  assert.deepEqual([m2.usedMass, m2.usedTime], [45, 35]);
  assert.deepEqual([m1.remainingMass, m1.remainingTime], [0, 5]);
  assert.deepEqual([m2.remainingMass, m2.remainingTime], [0, 0]);
});

test('стр. 13, поломка после старта: A выполнена М1, лимит М2 → 25 мин; М2 берёт C+D (35 кг, 25 мин); итог 2 срочные, 65 кг', () => {
  let shift = load('control-two-trucks');
  shift = markCompleted(shift, 'A', 'M1', '2026-12-05T10:00:00+05:00');
  shift = setTruckLimit(shift, 'M2', 'timeLimit', 25);
  const p = plan(shift);
  const [m1, m2] = p.trucks;
  assert.deepEqual(m1.completed.map((c) => c.id), ['A'], 'выполненный заезд сохранён в истории');
  assert.equal(m1.remainingMass, 0, 'первая машина загружена полностью');
  assert.deepEqual(ids(m1), []);
  assert.deepEqual(ids(m2), ['C', 'D']);
  assert.equal(m2.plannedMass, 35);
  assert.equal(m2.plannedTime, 25);
  assert.equal(p.totals.urgent, 2);
  assert.equal(p.totals.mass, 65);
  // независимый эталон даёт те же показатели
  const ref = bruteForce(parseShift(shift));
  assert.deepEqual([ref.urgent, ref.mass, ref.time], [p.totals.urgent, p.totals.mass, p.totals.time]);
});

test('стр. 13, «как проверить»: последовательное распределение (сначала М2) теряет срочную точку', () => {
  const input = JSON.parse(readFileSync(new URL('../data/presets/sequential-trap.json', import.meta.url), 'utf8'));
  const joint = plan(input, 'C');
  const sequential = plan(input, 'B');
  assert.ok(joint.totals.urgent > sequential.totals.urgent, 'совместный план вывозит больше срочных');
  const ref = bruteForce(parseShift(input));
  assert.equal(joint.totals.urgent, ref.urgent);
  assert.equal(joint.totals.mass, ref.mass);
});

test('объяснение: воронка критериев для контрольной смены двух машин сходится к одному плану', () => {
  const shift = parseShift(load('control-two-trucks'));
  const p = planShift(shift);
  const funnel = decisionFunnel(shift, p);
  assert.ok(funnel.total > 1);
  const urgentStage = funnel.stages.find((s) => s.key === 'urgent');
  assert.equal(urgentStage.value, 3);
  assert.equal(funnel.alternatives[0].chosen, true);
  assert.deepEqual(funnel.alternatives[0].lists, [['A'], ['B', 'C']]);
});
