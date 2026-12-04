// Свойство: режим C на любой смене совпадает с независимым полным перебором
// по (срочные, масса, время), а все три режима не нарушают лимиты и не
// назначают точку дважды. Смены генерируются детерминированно (фиксированный seed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShift, planShift } from '../src/core/index.js';
import { bruteForce, verifyPlan } from '../experiments/bruteforce.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomShift(rand, { trucks, points, withCompleted }) {
  const pick = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const shift = {
    name: 'random',
    trucks: Array.from({ length: trucks }, (_, i) => ({
      id: `M${i + 1}`,
      name: `Машина ${i + 1}`,
      massLimit: pick(0, 70),
      timeLimit: pick(0, 60),
    })),
    points: Array.from({ length: points }, (_, i) => ({
      id: String.fromCharCode(65 + i),
      name: `Точка ${i + 1}`,
      material: 'Бумага',
      fill: rand() < 0.5 ? pick(85, 100) : pick(0, 84),
      // половинки проверяют точную арифметику
      mass: pick(1, 40) + (rand() < 0.2 ? 0.5 : 0),
      time: pick(1, 30) + (rand() < 0.2 ? 0.25 : 0),
    })),
    completed: [],
  };
  if (withCompleted && points > 1) {
    const truck = shift.trucks[pick(0, trucks - 1)].id;
    shift.completed.push({ pointId: shift.points[pick(0, points - 1)].id, truckId: truck });
  }
  return shift;
}

test('режим C = полный перебор на 600 случайных сменах (1–2 машины, 1–9 точек, с выполненными заездами и без)', () => {
  const rand = rng(20261204);
  let checked = 0;
  for (let round = 0; round < 600; round += 1) {
    const input = randomShift(rand, {
      trucks: 1 + (round % 2),
      points: 1 + (round % 9),
      withCompleted: round % 3 === 0,
    });
    const shift = parseShift(input);
    const plan = planShift(shift, { algorithm: 'C' });
    const ref = bruteForce(shift);
    assert.deepEqual(
      [plan.totals.urgent, plan.totals.mass, plan.totals.time],
      [ref.urgent, ref.mass, ref.time],
      `смена #${round}: ${JSON.stringify(input)}`,
    );
    // правило равенства тоже совпадает: алфавитный список ID (для двух машин — затем М1 раньше М2)
    assert.deepEqual(plan.raw.lists, ref.lists, `смена #${round}: правило равенства`);
    checked += 1;
  }
  assert.equal(checked, 600);
});

test('режимы A, B, C не превышают лимиты и не назначают точку дважды', () => {
  const rand = rng(7);
  for (let round = 0; round < 300; round += 1) {
    const shift = parseShift(
      randomShift(rand, { trucks: 2, points: 3 + (round % 6), withCompleted: round % 2 === 0 }),
    );
    for (const algorithm of ['A', 'B', 'C']) {
      const plan = planShift(shift, { algorithm });
      const check = verifyPlan(shift, plan.raw.lists);
      assert.deepEqual(check, { violations: [], duplicates: 0 }, `режим ${algorithm}, смена #${round}`);
    }
  }
});

test('предельная смена (16 точек, 2 машины) считается быстро и точно при разных лимитах', () => {
  const rand = rng(42);
  for (const [m1, t1, m2, t2] of [[40, 30, 50, 40], [60, 60, 90, 90], [90, 80, 120, 100], [200, 200, 300, 300]]) {
    for (let round = 0; round < 5; round += 1) {
      const input = randomShift(rand, { trucks: 2, points: 16, withCompleted: false });
      input.trucks[0].massLimit = m1;
      input.trucks[0].timeLimit = t1;
      input.trucks[1].massLimit = m2;
      input.trucks[1].timeLimit = t2;
      const shift = parseShift(input);
      const started = performance.now();
      const plan = planShift(shift, { algorithm: 'C' });
      const elapsed = performance.now() - started;
      assert.ok(elapsed < 1500, `лимиты ${m1}/${t1}, ${m2}/${t2}: решение заняло ${elapsed.toFixed(0)} мс`);
      assert.equal(plan.stats.exact, true, 'оптимальность доказана, бюджет перебора не исчерпан');
      assert.deepEqual(verifyPlan(shift, plan.raw.lists), { violations: [], duplicates: 0 });
    }
  }
});
