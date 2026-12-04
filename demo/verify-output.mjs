#!/usr/bin/env node
// Проверка готовых материалов:  npm run demo:verify
// • финальный ролик: длительность 20–40 с, 1920×1080, H.264; три кадра (начало, действие, результат);
//   поиск пустого экрана (кадры без деталей по энтропии яркости и чёрные участки);
// • интро HyperFrames: 5 с, 1920×1080; • SRT: 3–5 реплик в пределах ролика, одна — на моменте результата.
// Итог — demo/output/checks/verify.json и кадры в demo/output/checks/.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'demo', 'output');
const checks = join(out, 'checks');
mkdirSync(checks, { recursive: true });
const problems = [];
const need = (cond, message) => {
  if (!cond) problems.push(message);
  return cond;
};

const probe = (file) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.width);
  return { codec: v.codec_name, width: v.width, height: v.height, fps: v.r_frame_rate, duration: Number(j.format.duration), sizeMB: Number((j.format.size / 1e6).toFixed(2)) };
};
const frame = (file, t, name) => {
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', join(checks, name)]);
  return `demo/output/checks/${name}`;
};
const blankScan = (file) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=4,entropy,metadata=print:file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const samples = [];
  let t = null;
  for (const line of r.stdout.split(/\r?\n/)) {
    const pt = /pts_time:([\d.]+)/.exec(line);
    if (pt) t = Number(pt[1]);
    const en = /normalized_entropy\.normal\.Y=([\d.]+)/.exec(line);
    if (en && t !== null) samples.push({ t, entropy: Number(en[1]) });
  }
  const black = spawnSync('ffmpeg', ['-v', 'info', '-i', file, '-vf', 'blackdetect=d=0.25:pix_th=0.08', '-an', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const blackRuns = [...black.stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((x) => ({ from: Number(x[1]), to: Number(x[2]) }));
  return { samples: samples.length, minEntropy: Math.min(...samples.map((s) => s.entropy)), blankFrames: samples.filter((s) => s.entropy < 0.03).map((s) => s.t), blackRuns };
};

/* ---------- финальный ролик ---------- */
const finalMp4 = join(out, 'greentech-demo.mp4');
const timeline = JSON.parse(readFileSync(join(root, 'demo', 'remotion', 'src', 'timeline.json'), 'utf8'));
const take = JSON.parse(readFileSync(join(out, 'playwright', 'take.json'), 'utf8'));
const fps = timeline.fps;
const actionStart = timeline.action.from / fps;
const toVideo = (markMs) => actionStart + (markMs - (timeline.action.trimBefore / fps) * 1000) / 1000;
const report = { checkedAt: new Date().toISOString() };
if (need(existsSync(finalMp4), 'нет demo/output/greentech-demo.mp4')) {
  const info = probe(finalMp4);
  need(info.width === 1920 && info.height === 1080, `разрешение ${info.width}×${info.height}, нужно 1920×1080`);
  need(info.duration >= 20 && info.duration <= 40, `длительность ${info.duration.toFixed(1)} с вне 20–40 с`);
  need(info.codec === 'h264', `кодек ${info.codec}`);
  const tResult = toVideo(take.marks_ms.result);
  const moments = {
    start: 1.6,
    action: toVideo(take.marks_ms.typed) + 0.3,
    result: tResult + 1.6,
  };
  const frames = {
    start: frame(finalMp4, moments.start, 'final-1-start.png'),
    action: frame(finalMp4, moments.action, 'final-2-action.png'),
    result: frame(finalMp4, moments.result, 'final-3-result.png'),
    closeup: frame(finalMp4, (timeline.closeup.from + timeline.closeup.duration * 0.75) / fps, 'final-4-closeup.png'),
  };
  const blank = blankScan(finalMp4);
  need(blank.blankFrames.length === 0, `пустые кадры на ${blank.blankFrames.join(', ')} с`);
  need(blank.blackRuns.length === 0, `чёрные участки: ${JSON.stringify(blank.blackRuns)}`);
  report.final = { file: 'demo/output/greentech-demo.mp4', ...info, resultAppearsAt: Number(tResult.toFixed(2)), moments, frames, blank };
}

/* ---------- интро HyperFrames ---------- */
const intro = join(out, 'greentech-intro-hyperframes.mp4');
if (need(existsSync(intro), 'нет demo/output/greentech-intro-hyperframes.mp4')) {
  const info = probe(intro);
  need(Math.abs(info.duration - 5) < 0.1, `интро ${info.duration} с, нужно 5`);
  need(info.width === 1920 && info.height === 1080, `интро ${info.width}×${info.height}`);
  report.intro = { file: 'demo/output/greentech-intro-hyperframes.mp4', ...info, frame: frame(intro, 3.5, 'intro-3.5s.png'), blank: blankScan(intro) };
}

/* ---------- субтитры ---------- */
const srtFile = join(out, 'greentech-demo.srt');
if (need(existsSync(srtFile), 'нет demo/output/greentech-demo.srt')) {
  const sec = (s) => {
    const [h, m, rest] = s.split(':');
    const [sec2, ms] = rest.split(',');
    return Number(h) * 3600 + Number(m) * 60 + Number(sec2) + Number(ms) / 1000;
  };
  const cues = readFileSync(srtFile, 'utf8')
    .trim()
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const [a, b] = lines[1].split(' --> ');
      return { n: Number(lines[0]), from: sec(a), to: sec(b), text: lines.slice(2).join(' / ') };
    });
  need(cues.length >= 3 && cues.length <= 5, `реплик ${cues.length}, нужно 3–5`);
  const dur = report.final?.duration ?? 40;
  need(cues.every((c, i) => c.from < c.to && c.to <= dur + 0.01 && (i === 0 || c.from >= cues[i - 1].to - 0.001)), 'реплики пересекаются или выходят за ролик');
  const tResult = report.final?.resultAppearsAt;
  const atResult = cues.find((c) => tResult >= c.from - 0.6 && tResult <= c.from + 1.0);
  need(Boolean(atResult), `нет реплики, которая начинается вместе с результатом (${tResult} с)`);
  report.srt = { file: 'demo/output/greentech-demo.srt', cues, cueAtResult: atResult?.n ?? null };
}

report.ok = problems.length === 0;
report.problems = problems;
writeFileSync(join(checks, 'verify.json'), `${JSON.stringify(report, null, 2)}\n`);
if (report.final) {
  const f = report.final;
  console.log(`Ролик: ${f.width}×${f.height}, ${f.duration.toFixed(1)} с, ${f.codec}, ${f.sizeMB} МБ; результат на ${f.resultAppearsAt} с`);
  console.log(`  кадры: ${Object.values(f.frames).join(', ')}`);
  console.log(`  пустой экран: кадров с энтропией < 0,03 — ${f.blank.blankFrames.length}, чёрных участков — ${f.blank.blackRuns.length} (мин. энтропия ${f.blank.minEntropy.toFixed(3)})`);
}
if (report.intro) console.log(`Интро: ${report.intro.width}×${report.intro.height}, ${report.intro.duration.toFixed(2)} с`);
if (report.srt) console.log(`SRT: ${report.srt.cues.length} реплик, на моменте результата — №${report.srt.cueAtResult}`);
console.log(report.ok ? 'Проверка пройдена.' : `Проблемы:\n- ${problems.join('\n- ')}`);
process.exit(report.ok ? 0 : 1);
