#!/usr/bin/env node
// Монтажный лист из записи Playwright:  npm run demo:edit
//
// Читает demo/output/playwright/take.json (метки времени, координаты элементов и числа плана,
// считанные из интерфейса) и готовит всё, что зависит от записи:
//   • demo/remotion/public/take.mp4 и result-still.png — материал для Remotion;
//   • demo/remotion/src/timeline.json — сцены, приближения и титры ролика;
//   • demo/output/greentech-demo.srt — английские субтитры с теми же таймингами.
// После любого изменения интерфейса: npm run demo:record → npm run demo:edit → npm run demo:render
// (или всё сразу: npm run demo:all). Если числа в интерфейсе изменились так, что титры стали бы
// неверными, скрипт остановится с ошибкой, а не соберёт ролик с устаревшими цифрами.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const takeDir = join(root, 'demo', 'output', 'playwright');
const remotion = join(root, 'demo', 'remotion');
const FPS = 30;
const W = 1920;
const H = 1080;

const take = JSON.parse(readFileSync(join(takeDir, 'take.json'), 'utf8'));
const m = take.marks_ms;
for (const k of ['plan-before', 'field', 'typed', 'enter', 'result', 'm2-card', 'kpi', 'deferred', 'end']) {
  if (typeof m[k] !== 'number') throw new Error(`В take.json нет метки «${k}» — перезапишите: npm run demo:record`);
}

/* ------------------------------------------------ числа из интерфейса (не набираем руками) */
const fail = (what, value) => {
  throw new Error(`Не удалось разобрать ${what}: «${value}». Проверьте интерфейс и титры в demo/edit/build-edit.mjs`);
};
const ofCount = (s, what) => {
  const r = /^(\d+) из (\d+)$/.exec(s ?? '');
  if (!r) fail(what, s);
  return { n: Number(r[1]), of: Number(r[2]) };
};
const amount = (s, unit, what) => {
  const r = new RegExp(`^(\\d+(?:,\\d+)?) ${unit}$`).exec(s ?? '');
  if (!r) fail(what, s);
  return r[1];
};
const planLists = (s) => {
  const out = {};
  for (const part of (s ?? '').split('·')) {
    const r = /^\s*(М\d):\s*(.+?)\s*$/.exec(part);
    if (!r) fail('план', s);
    out[r[1]] = r[2].split('+').map((x) => x.replace('✓', '').trim());
  }
  return out;
};
const gauge = (s, unit, what) => {
  const r = new RegExp(`^(\\d+(?:,\\d+)?) / (\\d+(?:,\\d+)?) ${unit}$`).exec(s ?? '');
  if (!r) fail(what, s);
  return { used: r[1], limit: r[2] };
};

const before = {
  plan: planLists(take.before.plan),
  urgent: ofCount(take.before.urgent, 'срочные до'),
  mass: amount(take.before.mass, 'кг', 'масса до'),
};
const after = {
  plan: planLists(take.after.plan),
  urgent: ofCount(take.after.urgent, 'срочные после'),
  mass: amount(take.after.mass, 'кг', 'масса после'),
  time: amount(take.after.time, 'мин', 'время после'),
  m2mass: gauge(take.after.m2[0], 'кг', 'масса М2'),
  m2time: gauge(take.after.m2[1], 'мин', 'время М2'),
  deferred: take.after.deferred,
};
const verified = /сверено перебором ([\d\s ]+) вариант/.exec(take.after.verdict ?? '');
if (!verified) fail('отметку сверки', take.after.verdict);
const variants = verified[1].replace(/\D/g, '');
const fromLimit = take.start_value;
const toLimit = take.end_value;
if (!/^\d+$/.test(fromLimit) || !/^\d+$/.test(toLimit)) fail('лимит времени М2', `${fromLimit} → ${toLimit}`);
const lost = Number(fromLimit) - Number(toLimit);
const postponed = after.deferred.filter((id) => !after.plan['М1'].includes(id) && !after.plan['М2'].includes(id));
if (postponed.length !== 1) fail('отложенные точки', after.deferred.join(', '));
const pid = postponed[0];
const bothBlocked = /М1 — ни по массе, ни по времени; М2 — ни по массе, ни по времени/.test(take.deferred_reason ?? '');
if (!bothBlocked) fail(`причину отложенной точки ${pid}`, take.deferred_reason);

const list = (ids) => ids.join(' + ');
const ruPlural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  return b === 1 ? one : many;
};
const en = (s) => s.replace(/М/g, 'M');

/* ------------------------------------------------ сцены, мс */
const INTRO = 3600;
const a0 = Math.max(0, m['plan-before'] - 700);
const a1 = Math.min(m.end, m.deferred + 1900);
const ACTION = a1 - a0;
const CLOSE = 6600;
const OUTRO = 3000;
// Кадр для крупного плана: курсор уже стоит на заголовке «Машина 2», отметка клика погасла.
const stillAt = Math.min(m['m2-card'] + 1300, m.kpi - 600);
const total = INTRO + ACTION + CLOSE + OUTRO;
const f = (ms) => Math.round((ms * FPS) / 1000);

/* ------------------------------------------------ камера: приближения по координатам элементов */
const bx = take.boxes;
const center = (b) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2 });
const clampCam = ({ s, cx, cy }) => ({
  s: Number(s.toFixed(3)),
  cx: Math.round(Math.min(W - W / 2 / s, Math.max(W / 2 / s, cx))),
  cy: Math.round(Math.min(H - H / 2 / s, Math.max(H / 2 / s, cy))),
});
const fit = (b, pad = 60, max = 2.2) => clampCam({ s: Math.min(max, W / (b.w + 2 * pad), H / (b.h + 2 * pad)), ...center(b) });
const union = (...bs) => {
  const x = Math.min(...bs.map((b) => b.x));
  const y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};
const FULL = { s: 1, cx: W / 2, cy: H / 2 };
const camField = clampCam({ s: 1.6, ...center(bx.before.field) });
// Сверху кадра — титр (≈150 px): верх области ставим под ним, чтобы титр не закрывал заголовок плана.
const TITLE_SPACE = 160;
const fitUnderTitle = (b, pad = 30, max = 1.6) => {
  const s = Math.min(max, W / (b.w + 2 * pad), (H - TITLE_SPACE - pad) / (b.h + pad));
  return clampCam({ s, cx: b.x + b.w / 2, cy: b.y + (H / 2 - TITLE_SPACE) / s });
};
const camPlan = fitUnderTitle(union(bx.after.heading, bx.after.kpis, bx.after.m2card));
const camDeferred = fit(bx.deferredB, 140, 1.7);
const camKpis = fit(union(bx.after.heading, bx.after.kpis), 50, 2);
const camM2 = fit(bx.after.m2card, 50, 2);
const local = (ms) => f(ms - a0);
const actionCamera = [
  { frame: 0, ...FULL },
  { frame: local(m.field - 750), ...FULL },
  { frame: local(m.field - 50), ...camField },
  { frame: local(m.enter - 900), ...camField },
  { frame: local(m.enter - 120), ...FULL },
  { frame: local(m.result + 450), ...FULL },
  { frame: local(m.result + 1250), ...camPlan },
  { frame: local(m.kpi + 700), ...camPlan },
  { frame: local(m.kpi + 1450), ...FULL },
  { frame: local(m.deferred - 150), ...FULL },
  { frame: local(m.deferred + 650), ...camDeferred },
  { frame: f(ACTION), ...camDeferred },
];
// Крупный план: кадр результата в карточке слева (BOX), справа — цифры. Камера считается для размера карточки.
const BOX = { x: 80, y: 96, w: 1160, h: 860 };
const fitIn = (b, pad) => {
  const s = Math.min(2.4, BOX.w / (b.w + 2 * pad), BOX.h / (b.h + 2 * pad));
  const { cx } = center(b);
  // Область ниже окна по высоте — прижимаем её к верху карточки (под ней видно продолжение плана, а не шапку).
  const cy = b.y - pad + BOX.h / 2 / s;
  return {
    s: Number(s.toFixed(3)),
    cx: Math.round(Math.min(W - BOX.w / 2 / s, Math.max(BOX.w / 2 / s, cx))),
    cy: Math.round(Math.min(H - BOX.h / 2 / s, Math.max(BOX.h / 2 / s, cy))),
  };
};
const closePlan = fitIn(union(bx.after.heading, bx.after.kpis, bx.after.m2card), 30);
// Заголовок плана и три первых показателя (срочные, масса, время) — самое важное крупно.
const kpiRow = union(bx.after.heading, bx.after.kpis);
const closeKpis = fitIn({ ...kpiRow, w: Math.round(bx.after.kpis.w * 0.76) }, 24);
const closeM2 = fitIn(bx.after.m2card, 30);
const closeCamera = [
  { frame: 0, ...closePlan },
  { frame: f(700), ...closePlan },
  { frame: f(1500), ...closeKpis },
  { frame: f(3500), ...closeKpis },
  { frame: f(4400), ...closeM2 },
  { frame: f(CLOSE), ...closeM2 },
];
for (const cam of [actionCamera, closeCamera]) {
  for (let i = 1; i < cam.length; i += 1) if (cam[i].frame <= cam[i - 1].frame) cam[i].frame = cam[i - 1].frame + 1;
}

/* ------------------------------------------------ титры (RU — в кадре, EN — SRT), мс от начала ролика */
const A = INTRO - a0; // перевод метки записи во время ролика
const C = INTRO + ACTION;
const cues = [
  {
    from: 350,
    to: INTRO - 150,
    ru: null,
    en: `Truck 2 is ${lost} minutes late — the dispatcher needs a new plan.`,
  },
  {
    from: INTRO + 300,
    to: A + m.field - 300,
    ru: `Сейчас: М1 — ${list(before.plan['М1'])}, М2 — ${list(before.plan['М2'])} · ${before.urgent.n} срочные из ${before.urgent.of}, ${before.mass} кг`,
    en: `Current plan: Truck 1 takes ${list(before.plan['М1'])}, Truck 2 takes ${list(before.plan['М2'])} — ${before.urgent.n} of ${before.urgent.of} urgent points, ${before.mass} kg.`,
  },
  {
    from: A + m.field - 300,
    to: A + m.result + 300,
    ru: `Машина 2 задерживается: лимит времени ${fromLimit} → ${toLimit} мин, Enter`,
    en: `The dispatcher cuts Truck 2's time limit from ${fromLimit} to ${toLimit} minutes and presses Enter.`,
  },
  {
    from: A + m.result + 300,
    to: C - 150,
    ru: null,
    en: `Replanned instantly: Truck 2 takes ${list(after.plan['М2'])}. Point ${pid} is postponed — no room left.`,
  },
  {
    from: C + 300,
    to: C + CLOSE - 150,
    ru: null,
    en: `Result: ${after.urgent.n} of ${after.urgent.of} urgent points, ${after.mass} kg in ${after.time} min — checked against all ${variants} options.`,
  },
];
const titles = [
  { from: cues[1].from, to: cues[1].to, text: cues[1].ru },
  { from: cues[2].from, to: cues[2].to, text: cues[2].ru },
  {
    from: A + m.result + 300,
    to: A + m.kpi + 1500,
    text: `План пересчитан: М2 — ${list(after.plan['М2'])} · ${after.urgent.n} срочные из ${after.urgent.of}, ${after.mass} кг`,
  },
  {
    from: A + m.deferred - 300,
    to: C - 120,
    text: `Точка ${pid} отложена: ни М1, ни М2 не хватает ни массы, ни времени`,
  },
];
const toFrames = (x) => ({ ...x, from: f(x.from), to: f(x.to) });

const timeline = {
  generatedFrom: 'demo/output/playwright/take.json',
  recordedAt: take.recordedAt,
  fps: FPS,
  width: W,
  height: H,
  durationInFrames: f(total),
  intro: {
    from: 0,
    duration: f(INTRO),
    eyebrow: 'Вывоз вторсырья · Диспетчерская GreenTech',
    title: `Машина 2 задерживается на ${lost} минут — диспетчеру нужен новый план вывоза`,
    sub: 'IT Fest 2026 · Co-Pilot · кейс GreenTech',
  },
  action: {
    from: f(INTRO),
    duration: f(ACTION),
    trimBefore: f(a0),
    camera: actionCamera,
  },
  closeup: {
    from: f(INTRO + ACTION),
    duration: f(CLOSE),
    still: 'result-still.png',
    box: BOX,
    camera: closeCamera,
    eyebrow: 'Результат пересчёта',
    stats: [
      { at: f(900), big: `${after.urgent.n} из ${after.urgent.of}`, label: 'срочных точек вывозим', tone: 'urgent' },
      { at: f(1700), big: `${after.mass} кг`, label: `за ${after.time} мин заездов`, tone: 'ink' },
      { at: f(4300), big: `М2: ${list(after.plan['М2'])}`, label: `${after.m2mass.used} / ${after.m2mass.limit} кг · ${after.m2time.used} / ${after.m2time.limit} мин`, tone: 'm2' },
    ],
    note: {
      at: f(5000),
      text: `Оптимальность подтверждена полным перебором: ${variants} ${ruPlural(Number(variants), 'вариант', 'варианта', 'вариантов')}. Точка ${pid} отложена — причина видна в плане.`,
    },
  },
  outro: {
    from: f(INTRO + ACTION + CLOSE),
    duration: f(OUTRO),
    title: 'Вывоз вторсырья · Диспетчерская GreenTech',
    sub: 'План пересчитывается за секунду и объясняет, почему выбраны именно эти точки',
    vector: 'Следующий шаг — диспетчерская для перевозчиков вторсырья в Казахстане',
    url: 'gennadiy0041.github.io/greentech-recycling-dispatch',
  },
  titles: titles.map(toFrames),
  numbers: { fromLimit, toLimit, before, after, variants, postponed: pid },
  // «C + D» не разрывается при переносе строки: пробелы вокруг плюса — неразрывные.
  srt: cues.map(({ from, to, en: text }) => ({ from, to, text: en(text).replace(/ \+ /g, ' + ') })),
};

/* ------------------------------------------------ файлы */
mkdirSync(join(remotion, 'public'), { recursive: true });
mkdirSync(join(remotion, 'src'), { recursive: true });
const takeVideo = join(takeDir, 'take.mp4');
if (!existsSync(takeVideo)) throw new Error('Нет demo/output/playwright/take.mp4 — сначала npm run demo:record');
copyFileSync(takeVideo, join(remotion, 'public', 'take.mp4'));
const still = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', (stillAt / 1000).toFixed(3), '-i', takeVideo, '-frames:v', '1', join(remotion, 'public', 'result-still.png')], { encoding: 'utf8' });
if (still.status !== 0) throw new Error(`ffmpeg не извлёк кадр результата:\n${still.stderr}`);
writeFileSync(join(remotion, 'src', 'timeline.json'), `${JSON.stringify(timeline, null, 2)}\n`);

const stamp = (ms) => {
  const t = Math.max(0, Math.round(ms));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(t / 3600000))}:${p(Math.floor(t / 60000) % 60)}:${p(Math.floor(t / 1000) % 60)},${p(t % 1000, 3)}`;
};
// Не длиннее двух строк: делим реплику по словам на две примерно равные части.
const wrap = (text, max = 46) => {
  if (text.length <= max) return text;
  const words = text.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const score = Math.max(a.length, b.length);
    if (!best || score < best.score) best = { score, lines: `${a}\r\n${b}` };
  }
  return best.lines;
};
const srt = timeline.srt.map((c, i) => `${i + 1}\r\n${stamp(c.from)} --> ${stamp(c.to)}\r\n${wrap(c.text)}\r\n`).join('\r\n');
const srtPath = join(root, 'demo', 'output', 'greentech-demo.srt');
writeFileSync(srtPath, `${srt}\r\n`);

console.log(`Монтаж: ${(total / 1000).toFixed(1)} с, ${timeline.durationInFrames} кадров @ ${FPS} fps`);
console.log(`  интро 0–${(INTRO / 1000).toFixed(1)} с · действие до ${((INTRO + ACTION) / 1000).toFixed(1)} с · крупный план до ${((INTRO + ACTION + CLOSE) / 1000).toFixed(1)} с · финал`);
console.log(`  результат в кадре на ${((A + m.result) / 1000).toFixed(2)} с ролика: М2 — ${list(after.plan['М2'])}, ${after.urgent.n} из ${after.urgent.of}, ${after.mass} кг`);
console.log(`  субтитры EN: demo/output/greentech-demo.srt (${timeline.srt.length} реплик)`);
