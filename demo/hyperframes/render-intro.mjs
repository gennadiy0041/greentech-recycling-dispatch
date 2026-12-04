#!/usr/bin/env node
// Интро 5 с на HyperFrames:  npm run demo:intro  → demo/output/greentech-intro-hyperframes.mp4
//
// 1. Вырезает из записи Playwright (demo/output/playwright/take.mp4) фрагмент «25 → Enter → новый план»
//    по меткам времени и координатам из take.json → demo/hyperframes/assets/fragment.mp4.
// 2. Кладёт шрифты интерфейса (Bahnschrift, Segoe UI) из C:\Windows\Fonts в assets/fonts — в git они не попадают.
// 3. Проверяет композицию (hyperframes check) и рендерит MP4.
// HyperFrames 0.10.15 требует Node.js ≥ 22.19. Если текущий Node старее, скрипт ищет переносной
// %LOCALAPPDATA%\Programs\node-v22.*-win-x64 или путь из переменной HYPERFRAMES_NODE (папка с node.exe).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const CLI = 'hyperframes@0.10.15';
const out = join(root, 'demo', 'output', 'greentech-intro-hyperframes.mp4');

const need = [22, 19];
const ok = (v) => {
  const [a, b] = v.replace(/^v/, '').split('.').map(Number);
  return a > need[0] || (a === need[0] && b >= need[1]);
};
let nodeDir = null;
if (!ok(process.version)) {
  const candidates = [];
  if (process.env.HYPERFRAMES_NODE) candidates.push(process.env.HYPERFRAMES_NODE);
  const programs = join(process.env.LOCALAPPDATA ?? '', 'Programs');
  if (existsSync(programs)) {
    for (const d of readdirSync(programs).filter((n) => /^node-v\d+\.\d+\.\d+-win-x64$/.test(n)).sort().reverse()) candidates.push(join(programs, d));
  }
  nodeDir = candidates.find((d) => existsSync(join(d, 'node.exe')) && ok(spawnSync(join(d, 'node.exe'), ['--version'], { encoding: 'utf8' }).stdout.trim()));
  if (!nodeDir) throw new Error(`HyperFrames требует Node.js ≥ 22.19 (сейчас ${process.version}). Обновите Node или задайте HYPERFRAMES_NODE.`);
  console.log(`Node ${process.version} старее 22.19 — для HyperFrames беру ${nodeDir}`);
}
const env = { ...process.env, ...(nodeDir ? { PATH: `${nodeDir}${delimiter}${process.env.PATH}` } : {}) };
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: here, env, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} → код ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};

// 1. Фрагмент записи
const takeDir = join(root, 'demo', 'output', 'playwright');
const take = JSON.parse(readFileSync(join(takeDir, 'take.json'), 'utf8'));
const m = take.marks_ms;
const field = take.boxes.before.field;
const heading = take.boxes.before.heading;
const crop = { w: 1200, h: 675 };
crop.x = Math.max(0, Math.min(1920 - crop.w, field.x - 50));
crop.y = Math.max(0, Math.min(1080 - crop.h, heading.y - 22));
const start = Math.max(0, (m.enter - 2200) / 1000);
mkdirSync(join(here, 'assets', 'fonts'), { recursive: true });
run('ffmpeg', [
  '-y', '-v', 'error', '-ss', start.toFixed(3), '-t', '4.6', '-i', join(takeDir, 'take.mp4'),
  '-vf', `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},fps=30`, '-an',
  '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(here, 'assets', 'fragment.mp4'),
], { shell: false });
console.log(`Фрагмент: ${start.toFixed(2)}–${(start + 4.6).toFixed(2)} с записи, кадр ${crop.w}×${crop.h} от (${crop.x}, ${crop.y})`);

// 2. Шрифты интерфейса
const fonts = join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts');
for (const f of ['bahnschrift.ttf', 'segoeui.ttf', 'seguisb.ttf']) {
  const src = join(fonts, f);
  if (!existsSync(src)) throw new Error(`Нет шрифта ${src} — интро рассчитано на шрифты Windows из интерфейса`);
  copyFileSync(src, join(here, 'assets', 'fonts', f));
}

// 3. Проверка и рендер
const check = JSON.parse(run('npx', ['--yes', CLI, 'check', '--json']));
const errors = (check.findings ?? check.errors ?? []).filter((x) => (x.severity ?? x.level) === 'error');
console.log(`hyperframes check: ${check.ok === false || errors.length ? `ошибок ${errors.length}` : 'без ошибок'}`);
if (check.ok === false && errors.length) throw new Error(JSON.stringify(errors, null, 2));
// Относительный путь: через оболочку Windows путь с пробелом («Co pilot») разрывался бы на два аргумента.
run('npx', ['--yes', CLI, 'render', '--output', '../output/greentech-intro-hyperframes.mp4', '--quality', 'delivery', '--video-frame-format', 'png', '--quiet']);
console.log(`Готово: demo/output/greentech-intro-hyperframes.mp4 (${(statSync(out).size / 1e6).toFixed(1)} МБ)`);
