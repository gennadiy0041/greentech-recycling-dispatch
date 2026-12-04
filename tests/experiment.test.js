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

test('S4 — контрпример K–P: B отдаёт K+L второй машине (2 срочные, 40 кг), C — М1: K, М2: L+M (3 срочные, 52 кг, 21 мин)', () => {
  const s = scenarios.find((x) => x.id === 'S4-R1');
  assert.deepEqual(s.modes.B.lists, [[], ['K', 'L']]);
  assert.deepEqual([s.modes.B.urgent, s.modes.B.mass], [2, 40]);
  assert.deepEqual(s.modes.C.lists, [['K'], ['L', 'M']]);
  assert.deepEqual([s.modes.C.urgent, s.modes.C.mass, s.modes.C.time], [3, 52, 21]);
  // независимый перебор подтверждает оптимум и находит все равноценные назначения
  assert.deepEqual([s.reference.urgent, s.reference.mass, s.reference.time], [3, 52, 21]);
  assert.equal(s.reference.optimalCount, 4);
  assert.equal(s.reference.enumerated, 3 ** 5);
  // объяснение называет причину: K подходит обеим машинам, M (11 мин) — только второй
  const text = s.explainBC.join(' ');
  assert.match(text, /K и L помещаются и в М1/);
  assert.match(text, /M доступна только М2: заезд 11 мин > лимита М1 10 мин/);
});

test('S4: точка P (45 кг) не попадает ни в один план — она недоступна обеим машинам', () => {
  for (const s of scenarios.filter((x) => x.shift === 'S4')) {
    for (const k of ['A', 'B', 'C']) {
      assert.ok(!s.modes[k].lists.flat().includes('P'), `${s.id} ${k}`);
    }
  }
});

test('в R3 все режимы получают одну и ту же выполненную точку на одной и той же машине', () => {
  for (const s of scenarios.filter((x) => x.run === 'R3')) {
    const done = ['A', 'B', 'C'].map((k) => JSON.stringify(s.modes[k].completed));
    assert.equal(new Set(done).size, 1, s.id);
    assert.equal(s.input.completed.length, 1, s.id);
  }
});

test('набор смен покрывает ограничение по массе, по времени, точное заполнение и недоступную точку', () => {
  const r1 = (shift) => scenarios.find((x) => x.id === `${shift}-R1`);
  const usedBy = (s, t) => {
    const ids = [...s.modes.C.lists[t], ...s.modes.C.completed[t]];
    const pts = new Map(s.input.points.map((p) => [p.id, p]));
    return { mass: ids.reduce((a, id) => a + pts.get(id).mass, 0), time: ids.reduce((a, id) => a + pts.get(id).time, 0) };
  };
  // S1 — обе машины упираются в лимит массы
  const s1 = r1('S1');
  s1.trucks.forEach((t, i) => assert.equal(usedBy(s1, i).mass, t.massLimit, `S1 М${i + 1}`));
  // S2 — обе машины упираются в лимит времени
  const s2 = r1('S2');
  s2.trucks.forEach((t, i) => assert.equal(usedBy(s2, i).time, t.timeLimit, `S2 М${i + 1}`));
  // S3 — точное заполнение: М1 ровно по массе, М2 ровно по времени
  const s3 = r1('S3');
  assert.equal(usedBy(s3, 0).mass, s3.trucks[0].massLimit);
  assert.equal(usedBy(s3, 1).time, s3.trucks[1].timeLimit);
  // S4 — точка P не помещается ни в одну машину
  const s4 = r1('S4');
  const p = s4.input.points.find((x) => x.id === 'P');
  assert.ok(s4.trucks.every((t) => p.mass > t.massLimit || p.time > t.timeLimit));
});
