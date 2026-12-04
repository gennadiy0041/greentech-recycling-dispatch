// Эксперимент стр. 14: 4 смены × 3 прогона. Режим C должен совпасть с эталоном во всех 12,
// ни один режим не нарушает лимиты, а раздельный режим B где-то теряет срочную точку.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, scenarioList } from '../experiments/run-experiment.js';

const scenarios = scenarioList().map((s) => evaluate(s.id, s.title, s.input, { shift: s.shift, run: s.run }));

test('12 сценариев: 4 смены по 5–8 точек, у каждой прогоны R1, R2, R3', () => {
  assert.equal(scenarios.length, 12);
  for (const s of scenarios) {
    assert.ok(s.input.points.length >= 5 && s.input.points.length <= 8, `${s.id}: ${s.input.points.length} точек`);
  }
  const r3 = scenarios.filter((s) => s.run === 'R3');
  assert.equal(r3.length, 4);
  for (const s of r3) assert.equal(s.input.completed.length, 1, `${s.id}: один выполненный заезд`);
});

test('режим C оптимален во всех 12 сценариях', () => {
  for (const s of scenarios) assert.ok(s.modes.C.optimal, s.id);
});

test('ни один режим не нарушает лимиты и не назначает точку дважды', () => {
  for (const s of scenarios) {
    for (const k of ['A', 'B', 'C']) {
      assert.deepEqual([s.modes[k].violations.length, s.modes[k].duplicates], [0, 0], `${s.id} ${k}`);
    }
  }
});

test('S2-R1: раздельный режим теряет срочную точку C, совместный её вывозит', () => {
  const s = scenarios.find((x) => x.id === 'S2-R1');
  assert.equal(s.modes.B.urgent + 1, s.modes.C.urgent);
  assert.ok(s.modes.C.lists.flat().includes('C'));
  assert.ok(!s.modes.B.lists.flat().includes('C'));
});

test('S4: точки A (60 кг) и F (50 мин) не попадают ни в один план — они недоступны обеим машинам', () => {
  for (const s of scenarios.filter((x) => x.shift === 'S4')) {
    for (const k of ['A', 'B', 'C']) {
      const served = s.modes[k].lists.flat();
      assert.ok(!served.includes('A') && !served.includes('F'), `${s.id} ${k}`);
    }
  }
});
