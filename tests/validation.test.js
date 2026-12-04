// Ввод смены: отклоняем повтор ID, заполнение вне 0–100 %, неположительные массу и время заезда.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateShift, parseNumber } from '../src/core/index.js';

const base = () => ({
  name: 'Проверка ввода',
  trucks: [{ id: 'M1', name: 'Машина 1', massLimit: 50, timeLimit: 35 }],
  points: [
    { id: 'A', name: 'Корпус 1', material: 'Бумага', fill: 90, mass: 30, time: 15 },
    { id: 'B', name: 'Столовая', material: 'Пластик', fill: 95, mass: 20, time: 20 },
  ],
  completed: [],
});

const pathsOf = (input) => validateShift(input).errors.map((e) => e.path);

test('корректная смена проходит проверку', () => {
  const r = validateShift(base());
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test('повтор ID отклоняется и указывает строку-оригинал', () => {
  const input = base();
  input.points[1].id = 'A';
  const r = validateShift(input);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.path), ['points.1.id']);
  assert.match(r.errors[0].message, /повторяется.*строке 1/);
});

test('повтор ID без учёта регистра и пробелов («a » = «A»)', () => {
  const input = base();
  input.points[1].id = 'a ';
  assert.deepEqual(pathsOf(input), ['points.1.id']);
});

test('заполнение вне 0–100 % отклоняется, границы 0 и 100 допустимы', () => {
  for (const bad of [-1, 100.5, 101, 'abc', '']) {
    const input = base();
    input.points[0].fill = bad;
    assert.deepEqual(pathsOf(input), ['points.0.fill'], `fill=${bad}`);
  }
  for (const ok of [0, 100, '85']) {
    const input = base();
    input.points[0].fill = ok;
    assert.deepEqual(pathsOf(input), [], `fill=${ok}`);
  }
});

test('неположительные масса и время заезда отклоняются', () => {
  for (const bad of [0, -5, '0', 'нет']) {
    const input = base();
    input.points[0].mass = bad;
    input.points[1].time = bad;
    assert.deepEqual(pathsOf(input), ['points.0.mass', 'points.1.time'], `value=${bad}`);
  }
});

test('лимиты машины: 0 допустим (машина пустая), отрицательный — ошибка', () => {
  const zero = base();
  zero.trucks[0].timeLimit = 0;
  assert.deepEqual(pathsOf(zero), []);
  const negative = base();
  negative.trucks[0].massLimit = -1;
  assert.deepEqual(pathsOf(negative), ['trucks.0.massLimit']);
});

test('десятичная запятая принимается, больше двух знаков — нет', () => {
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(parseNumber(' 7.25 '), 7.25);
  assert.ok(Number.isNaN(parseNumber('1e3')));
  const input = base();
  input.points[0].mass = '12,345';
  assert.deepEqual(pathsOf(input), ['points.0.mass']);
});

test('нельзя отметить выполненной несуществующую точку или дважды одну и ту же', () => {
  const input = base();
  input.completed = [
    { pointId: 'Z', truckId: 'M1' },
    { pointId: 'A', truckId: 'M1' },
    { pointId: 'A', truckId: 'M1' },
  ];
  assert.deepEqual(pathsOf(input), ['completed.0', 'completed.2']);
});

test('в парке одна или две машины', () => {
  const input = base();
  input.trucks = [];
  assert.ok(pathsOf(input).includes('trucks'));
});
