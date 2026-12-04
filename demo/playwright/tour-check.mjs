#!/usr/bin/env node
// Проверка тура «Пройти демо» в Microsoft Edge через Playwright CLI:  npm run demo:tour-check
// Два размера окна (1920×1080 и 1366×768), скриншоты шагов → demo/output/checks/tour/, протокол → tour-check.json.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const url = 'http://localhost:5173/';
const outDir = join(root, 'demo', 'output', 'checks', 'tour');
const SESSION = 'gttour';
const rel = (p) => relative(root, p).replaceAll('\\', '/');
const cli = (args, allowFail = false) => {
  const r = spawnSync('playwright-cli', [`-s=${SESSION}`, ...args], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 << 20 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0 && !allowFail) throw new Error(`playwright-cli ${args.join(' ')} → код ${r.status}\n${out}`);
  return out;
};
const up = async () => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false);

let server = null;
if (!(await up())) {
  server = spawn(process.execPath, ['server.js'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 40 && !(await up()); i += 1) await new Promise((r) => setTimeout(r, 250));
}
mkdirSync(join(outDir, '.run'), { recursive: true });
const results = [];
try {
  cli(['close'], true);
  cli(['open', url, `--config=${rel(join(here, 'cli.config.json'))}`]);
  for (const [width, height] of [[1920, 1080], [1366, 768]]) {
    const shots = join(outDir, `${width}x${height}`);
    mkdirSync(shots, { recursive: true });
    const source = readFileSync(join(here, 'tour-check.js'), 'utf8');
    const options = { url, shots: shots.replaceAll('\\', '/'), width, height };
    const file = join(outDir, '.run', `tour-${width}.js`);
    writeFileSync(file, source.replace(/\/\*OPTIONS\*\/[\s\S]*?\/\*END\*\//, `/*OPTIONS*/ ${JSON.stringify(options)} /*END*/`));
    const out = cli(['--raw', 'run-code', `--filename=${rel(file)}`]);
    const result = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    if (!result.ok) throw new Error(out);
    results.push(result);
    console.log(`${width}×${height}: запуск ✓ · прохождение 4 из 4 ✓ · выход посередине (Esc) ✓ · повторный запуск ✓ · закрытие крестиком ✓`);
    for (const row of result.log.filter((r) => r.step)) console.log(`  ${row.pass}${row.step}. ${row.title} — ${row.progress}`);
  }
  writeFileSync(join(outDir, 'tour-check.json'), `${JSON.stringify({ checkedAt: new Date().toISOString(), url, results }, null, 2)}\n`);
  console.log(`Протокол: ${rel(join(outDir, 'tour-check.json'))}, скриншоты: ${rel(outDir)}/<размер>/`);
} finally {
  cli(['close'], true);
  server?.kill();
}
