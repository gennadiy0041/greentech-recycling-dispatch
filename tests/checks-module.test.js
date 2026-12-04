// Экран «Контрольные прогоны» должен быть зелёным: прогоняем тот же модуль, что видит жюри.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildControlRuns } from '../src/checks/control-runs.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../data/presets/${name}.json`, import.meta.url), 'utf8'));

test('все контрольные прогоны экрана проверок проходят', () => {
  const presets = Object.fromEntries(
    ['control-one-truck', 'control-two-trucks', 'challenge-45-35', 'sequential-trap'].map((k) => [k, load(k)]),
  );
  const runs = buildControlRuns(presets);
  assert.ok(runs.length >= 9);
  for (const r of runs) {
    const res = r.run();
    assert.equal(res.pass, true, `${r.source}: ${r.title}\nожидалось: ${r.expected}\nфакт: ${res.actual}`);
  }
});
