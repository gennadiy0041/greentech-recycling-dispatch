// Операции диспетчера: отметка выполненного заезда с фактом, повторный клик и
// перезагрузка страницы не учитывают груз дважды, точный дефицит для отложенной срочной точки,
// сравнение двух планов, изменение жюри «84 % → 85 %».

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  diffPlans,
  isCompleted,
  markCompleted,
  parseShift,
  planShift,
  setTruckLimit,
  undoCompleted,
  updateCompleted,
  validateShift,
} from '../src/core/index.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/presets/${name}.json`, import.meta.url), 'utf8'));
const plan = (input) => planShift(parseShift(input));
const AT = '2026-12-05T10:00:00+05:00';

test('«Заезд выполнен» фиксирует машину, точку, массу и время; факт может отличаться от данных точки', () => {
  const two = load('control-two-trucks');
  const done = markCompleted(two, 'A', 'M1', AT, { mass: 28, time: 17 });
  const { pointId, truckId, mass, time, planMass, planTime, at } = done.completed[0];
  assert.deepEqual(
    { pointId, truckId, mass, time, planMass, planTime, at },
    { pointId: 'A', truckId: 'M1', mass: 28, time: 17, planMass: 30, planTime: 15, at: AT },
  );
  const p = plan(done);
  // М1: лимит 30 кг / 20 мин, факт A — 28 кг / 17 мин → остаток 2 кг и 3 мин
  assert.equal(p.trucks[0].completedMass, 28);
  assert.equal(p.trucks[0].completedTime, 17);
  assert.equal(p.trucks[0].remainingMass, 2);
  assert.equal(p.trucks[0].remainingTime, 3);
  assert.equal(p.trucks[0].completed[0].planMass, 30);
});

test('факт выполненного заезда можно поправить; неположительный факт отклоняется с указанием поля', () => {
  const two = load('control-two-trucks');
  const done = markCompleted(two, 'A', 'M1', AT);
  const fixed = updateCompleted(done, 'A', { time: 22 });
  const p = plan(fixed);
  assert.equal(p.trucks[0].completedTime, 22);
  assert.equal(p.trucks[0].locked, true, '22 мин при лимите 20 — превышение');
  assert.equal(p.trucks[0].overflowTime, 2);
  const bad = updateCompleted(done, 'A', { mass: 0 });
  const r = validateShift(bad);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), ['completed.0.mass']);
  assert.match(r.errors[0].message, /больше 0 кг/);
});

test('повторная отметка той же точки не принимается — груз не учитывается дважды', () => {
  const two = load('control-two-trucks');
  const once = markCompleted(two, 'A', 'M1', AT);
  assert.equal(isCompleted(once, 'A'), true);
  assert.throws(() => markCompleted(once, 'A', 'M1', AT), /уже выполнена/);
  assert.throws(() => markCompleted(once, 'A', 'M2', AT), /уже выполнена/);
  // смена с двумя записями об одной точке (например, испорченное хранилище) не проходит проверку
  const corrupted = structuredClone(once);
  corrupted.completed.push({ ...corrupted.completed[0] });
  assert.equal(validateShift(corrupted).ok, false);
});

test('перезагрузка страницы: смена из хранилища (JSON) даёт тот же план, груз A учтён один раз', () => {
  const two = load('control-two-trucks');
  const broken = setTruckLimit(markCompleted(two, 'A', 'M1', AT), 'M2', 'timeLimit', 25);
  const before = plan(broken);
  const restored = JSON.parse(JSON.stringify(parseShift(broken))); // как localStorage
  const after = plan(restored);
  assert.deepEqual(after.totals, before.totals);
  assert.equal(after.totals.mass, 65);
  assert.equal(after.trucks[0].completedMass, 30);
  // и повторная нормализация (validateShift → planShift → снова) ничего не добавляет
  const again = plan(JSON.parse(JSON.stringify(parseShift(restored))));
  assert.equal(again.totals.mass, 65);
});

test('отмена отметки возвращает точку в оптимизацию', () => {
  const two = load('control-two-trucks');
  const back = undoCompleted(markCompleted(two, 'A', 'M1', AT), 'A');
  assert.deepEqual(plan(back).totals, plan(two).totals);
});

test('дефицит отложенной срочной точки: после A+B (50 кг / 35 мин) для C нужно ещё 25 кг и 15 мин', () => {
  const p = plan(load('control-one-truck'));
  const c = p.deferred.find((d) => d.id === 'C');
  assert.equal(c.blockers[0].massShort, 25);
  assert.equal(c.blockers[0].timeShort, 15);
  assert.deepEqual({ truckId: c.fix.truckId, massShort: c.fix.massShort, timeShort: c.fix.timeShort }, { truckId: 'M1', massShort: 25, timeShort: 15 });
});

test('поломка: отложенной B не хватает у М1 20 кг и 15 мин, у М2 — 10 кг и 20 мин сверх остатка', () => {
  const two = load('control-two-trucks');
  const p = plan(setTruckLimit(markCompleted(two, 'A', 'M1', AT), 'M2', 'timeLimit', 25));
  const b = p.deferred.find((d) => d.id === 'B');
  // М1: 30 кг / 20 мин, после A свободно 0 кг и 5 мин → B (20 кг, 20 мин) не хватает 20 кг и 15 мин
  assert.deepEqual([b.blockers[0].massShort, b.blockers[0].timeShort], [20, 15]);
  // М2: 45 кг / 25 мин, C+D = 35 кг / 25 мин → свободно 10 кг и 0 мин → B не хватает 10 кг и 20 мин
  assert.deepEqual([b.blockers[1].massShort, b.blockers[1].timeShort], [10, 20]);
});

test('сравнение планов: снижение лимита М2 до 25 мин после A — выпала B, добавилась D, A ушла в историю', () => {
  const two = load('control-two-trucks');
  const before = plan(two);
  const after = plan(setTruckLimit(markCompleted(two, 'A', 'M1', AT), 'M2', 'timeLimit', 25));
  const d = diffPlans(before, after);
  assert.deepEqual(d.fleet.dropped, ['B']);
  assert.deepEqual(d.fleet.added, ['D']);
  assert.deepEqual(d.fleet.completed, ['A']);
  assert.deepEqual(d.delta, { urgent: -1, mass: -10, time: -10, points: 0 });
});

test('изменение жюри вне пресетов: заполнение D 84 % → 85 % делает её срочной и меняет план', () => {
  const one = load('control-one-truck');
  const p84 = structuredClone(one);
  p84.points.find((p) => p.id === 'D').fill = 84;
  const p85 = structuredClone(one);
  p85.points.find((p) => p.id === 'D').fill = '85';
  const a = plan(setTruckLimit(p84, 'M1', 'timeLimit', 30));
  const b = plan(setTruckLimit(p85, 'M1', 'timeLimit', 30));
  // 50 кг / 30 мин: при 84 % — A+D (1 срочная); при 85 % D срочная → A+D даёт 2 срочные
  assert.equal(a.totals.urgent, 1);
  assert.equal(b.totals.urgent, 2);
  assert.deepEqual(b.trucks[0].planned.map((x) => x.id), ['A', 'D']);
  assert.equal(b.deferred.find((x) => x.id === 'D'), undefined);
});
