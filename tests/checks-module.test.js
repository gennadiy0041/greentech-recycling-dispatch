// Экран «Контрольные прогоны» должен быть зелёным: прогоняем тот же модуль, что видит жюри.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildControlRuns } from '../src/checks/control-runs.js';

// Пресеты загружаем так же, как интерфейс: по data/presets/index.json.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));

test('все контрольные прогоны экрана проверок проходят', () => {
  const index = read('data/presets/index.json');
  const presets = Object.fromEntries(index.presets.map((p) => [p.key, read(p.file)]));
  const runs = buildControlRuns(presets);
  assert.ok(runs.length >= 10);
  assert.ok(runs.some((r) => r.key === 'p14-kp'), 'контрпример K–P в списке прогонов');
  for (const r of runs) {
    const res = r.run();
    assert.equal(res.pass, true, `${r.source}: ${r.title}\nожидалось: ${r.expected}\nфакт: ${res.actual}`);
  }
});
