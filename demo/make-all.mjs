#!/usr/bin/env node
// Пересобрать все демо-материалы после изменений интерфейса одной командой:  npm run demo:all
//   1. demo:record      — сценарий в Edge дважды из чистого состояния, свежая запись с курсором (Playwright CLI)
//   2. demo:edit        — монтажный лист, числа титров из интерфейса, субтитры EN (SRT)
//   3. demo:render      — ролик 1920×1080 (Remotion)
//   4. demo:intro       — интро 5 с (HyperFrames)
//   5. demo:tour-check  — тур «Пройти демо» (Driver.js): прохождение, выход посередине, повторный запуск
//   6. demo:verify      — длительность, разрешение, три кадра, пустой экран, SRT
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const steps = ['demo:record', 'demo:edit', 'demo:render', 'demo:intro', 'demo:tour-check', 'demo:verify'];
const started = Date.now();
for (const [i, step] of steps.entries()) {
  console.log(`\n=== ${i + 1}/${steps.length} npm run ${step}`);
  const r = spawnSync('npm', ['run', '--silent', step], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nОстановлено на шаге «${step}» (код ${r.status}). Исправьте причину выше и запустите npm run demo:all снова.`);
    process.exit(r.status ?? 1);
  }
}
console.log(`\nВсе материалы пересобраны за ${Math.round((Date.now() - started) / 1000)} с → demo/output/`);
