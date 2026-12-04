#!/usr/bin/env node
// Повторная съёмка демо одной командой:  npm run demo:record
//
// 1. Проверяет, что диспетчерская отвечает на http://localhost:5173 (если нет — сама запускает server.js).
// 2. Открывает Microsoft Edge через Playwright CLI (1920×1080, сессия gtdemo).
// 3. Прогон 1 — сценарий без записи: проверка локаторов и результата из чистого состояния.
// 4. Прогон 2 — тот же сценарий из того же состояния, свежая запись с курсором → demo/output/playwright/take.webm.
// 5. Перекодирует запись в MP4 (ffmpeg) и пишет take.json: метки времени, числа плана до и после.
//
// Флаги: --once (только записывающий прогон), --no-video (только проверка), --url=http://… (другой адрес),
//        --play --session=имя — проиграть сценарий в уже открытом окне (для внешней записи, например Recordly).
// Нужны: Node 18+, `npm i -g @playwright/cli@latest`, Microsoft Edge, ffmpeg в PATH.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const outDir = join(root, 'demo', 'output', 'playwright');
const runDir = join(outDir, '.run');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const url = (args.find((a) => a.startsWith('--url=')) ?? '--url=http://localhost:5173/').slice(6);
const SESSION = (args.find((a) => a.startsWith('--session=')) ?? '--session=gtdemo').slice(10);
const rel = (p) => relative(root, p).replaceAll('\\', '/');

function cli(cliArgs, { allowFail = false } = {}) {
  const r = spawnSync('playwright-cli', [`-s=${SESSION}`, ...cliArgs], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0 && !allowFail) throw new Error(`playwright-cli ${cliArgs.join(' ')} → код ${r.status}\n${out}`);
  return out;
}

async function serverUp() {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await serverUp()) return null;
  console.log('Диспетчерская не отвечает — запускаю node server.js');
  const child = spawn(process.execPath, ['server.js'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 40; i += 1) {
    if (await serverUp()) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`Сервер не поднялся на ${url}`);
}

function runScenario({ record, videoPath, external = false }) {
  const source = readFileSync(join(here, 'scenario.js'), 'utf8');
  const options = {
    url,
    record,
    video: videoPath ? videoPath.replaceAll('\\', '/') : '',
    pace: 1,
    viewport: external ? null : { width: 1920, height: 1080 },
    showCursor: external,
    cssZoom: external ? Number((args.find((a) => a.startsWith('--zoom=')) ?? '--zoom=0').slice(7)) || null : null,
  };
  const code = source.replace(/\/\*OPTIONS\*\/[\s\S]*?\/\*END\*\//, `/*OPTIONS*/ ${JSON.stringify(options)} /*END*/`);
  if (code === source) throw new Error('В scenario.js не найдены метки /*OPTIONS*/ … /*END*/');
  mkdirSync(runDir, { recursive: true });
  const file = join(runDir, record ? 'scenario.record.js' : 'scenario.check.js');
  writeFileSync(file, code);
  const out = cli(['--raw', 'run-code', `--filename=${rel(file)}`]);
  const json = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1);
  let result;
  try {
    result = JSON.parse(json);
  } catch {
    throw new Error(`Сценарий не вернул результат:\n${out}`);
  }
  if (!result.ok) throw new Error(`Сценарий завершился с ошибкой:\n${out}`);
  return result;
}

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.width) ?? {};
  return { width: v.width, height: v.height, fps: v.r_frame_rate, duration: Number(j.format?.duration ?? 0) };
}

function describe(plan) {
  return `${plan.plan} → срочные ${plan.urgent}, масса ${plan.mass}, время ${plan.time}`;
}

const started = Date.now();
if (flag('play')) {
  // Окно уже открыто (playwright-cli -s=<session> open --headed) и записывается внешней программой.
  const result = runScenario({ record: false, external: true });
  console.log(`Сценарий проигран в сессии ${SESSION}: ${describe(result.after)}`);
  writeFileSync(join(outDir, `play-${SESSION}.json`), `${JSON.stringify(result, null, 2)}\n`);
  process.exit(0);
}
const server = await ensureServer();
try {
  mkdirSync(outDir, { recursive: true });
  cli(['close'], { allowFail: true });
  cli(['open', url, `--config=${rel(join(here, 'cli.config.json'))}`]);

  let check = null;
  if (!flag('once')) {
    console.log('Прогон 1 из 2: сценарий без записи, из чистого состояния…');
    check = runScenario({ record: false });
    console.log(`  до:    ${describe(check.before)}\n  после: ${describe(check.after)}`);
  }
  if (flag('no-video')) {
    console.log('Готово: проверка без видео (--no-video).');
  } else {
    const webm = join(outDir, 'take.webm');
    const mp4 = join(outDir, 'take.mp4');
    rmSync(webm, { force: true });
    rmSync(mp4, { force: true });
    console.log(`Прогон ${check ? '2 из 2' : '1 из 1'}: тот же сценарий с записью и курсором…`);
    const take = runScenario({ record: true, videoPath: webm });
    if (!existsSync(webm) || statSync(webm).mtimeMs < started) throw new Error('Свежая запись take.webm не появилась');
    console.log(`  после: ${describe(take.after)}`);
    if (check && JSON.stringify(check.after) !== JSON.stringify(take.after)) {
      throw new Error('Прогоны дали разный результат — начальное состояние не совпало');
    }

    const ff = spawnSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', webm, '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4],
      { encoding: 'utf8' },
    );
    if (ff.status !== 0) console.warn(`ffmpeg не перекодировал запись (останется только WebM):\n${ff.stderr}`);
    const info = probe(existsSync(mp4) ? mp4 : webm);
    const meta = {
      recordedAt: new Date().toISOString(),
      url,
      scenario: 'Машина 2 задерживается: лимит времени М2 35 → 25 мин, Enter',
      video: existsSync(mp4) ? 'take.mp4' : 'take.webm',
      webm: 'take.webm',
      video_info: info,
      marks_ms: take.marks,
      viewport: take.viewport,
      boxes: take.boxes,
      start_value: take.startValue,
      end_value: take.endValue,
      before: take.before,
      after: take.after,
      deferred_reason: take.deferredReason,
      check_run: check ? { after: check.after, marks_ms: check.marks } : null,
    };
    writeFileSync(join(outDir, 'take.json'), `${JSON.stringify(meta, null, 2)}\n`);
    console.log(`Готово: ${rel(join(outDir, meta.video))} · ${info?.width}×${info?.height} · ${info?.duration?.toFixed(1)} с`);
    console.log(`Метки времени и числа плана: ${rel(join(outDir, 'take.json'))}`);
  }
} finally {
  cli(['close'], { allowFail: true });
  server?.kill();
}
