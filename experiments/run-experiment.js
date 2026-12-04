#!/usr/bin/env node
// Сравнительный эксперимент (стр. 14): 4 смены × 3 прогона × режимы A, B, C
// против независимого эталона (полный перебор). Плюс контрольные сравнения со стр. 12–13.
//
//   npm run experiment                                   — всё, отчёт в experiments/results/
//   node experiments/run-experiment.js --only S2-R1      — пересчитать одну строку и вывести её
//   node experiments/run-experiment.js --only S4-R1 --set M1.timeLimit=11 --set M.fill=84
//                                                        — та же строка после изменения входа жюри
//   node experiments/run-experiment.js --input my.json   — своя (или изменённая жюри) смена: 3 прогона
//   node experiments/run-experiment.js --input my.json --run R2
//
// Правила прогонов (одинаковое состояние передаётся всем режимам и эталону):
//   R1 — исходная смена;
//   R2 — лимит времени М2 снижен на 5 минут;
//   R3 — первый заезд плана C из R1 отмечен выполненным (первая точка М1 по ID, если у М1
//        нет заездов — первая точка М2), затем лимит времени М2 снижен на 5 минут.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { ALGORITHMS, explainModeGap, markCompleted, parseShift, planShift, setTruckLimit } from '../src/core/index.js';
import { bruteForce, verifyPlan } from './bruteforce.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'experiments', 'results');
const FIXED_AT = '2026-12-05T10:00:00+05:00';
const MODES = ['A', 'B', 'C'];
const RUN_TITLES = {
  R1: 'исходная смена',
  R2: 'лимит времени М2 −5 мин',
  R3: 'первый заезд плана C выполнен, лимит времени М2 −5 мин',
};

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));
const n = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

function timeIt(fn, minRepeats = 25, budgetMs = 120) {
  const samples = [];
  const started = performance.now();
  let result;
  while (samples.length < minRepeats || (performance.now() - started < budgetMs && samples.length < 2000)) {
    const t0 = performance.now();
    result = fn();
    samples.push(performance.now() - t0);
    if (samples.length >= minRepeats && performance.now() - started > budgetMs) break;
  }
  return { result, ms: median(samples), repeats: samples.length };
}

function firstVisit(plan) {
  for (const t of plan.trucks) {
    if (t.planned.length) return { pointId: t.planned[0].id, truckId: t.id };
  }
  return null;
}

export function buildRuns(base) {
  const m2 = base.trucks[1];
  const reduced = setTruckLimit(base, m2.id, 'timeLimit', m2.timeLimit - 5);
  const planC = planShift(parseShift(base), { algorithm: 'C' });
  const first = firstVisit(planC);
  const runs = [
    { run: 'R1', input: structuredClone({ ...base, completed: base.completed ?? [] }) },
    { run: 'R2', input: reduced },
  ];
  if (first) {
    const fixed = setTruckLimit(markCompleted(base, first.pointId, first.truckId, FIXED_AT), m2.id, 'timeLimit', m2.timeLimit - 5);
    runs.push({ run: 'R3', input: fixed, fixed: first });
  }
  return runs;
}

export function evaluate(id, title, input, extra = {}) {
  const shift = parseShift(input);
  const refTimed = timeIt(() => bruteForce(shift), 5, 60);
  const ref = refTimed.result;
  const modes = {};
  const plans = {};
  for (const key of MODES) {
    const timed = timeIt(() => planShift(shift, { algorithm: key }));
    const plan = timed.result;
    plans[key] = plan;
    const check = verifyPlan(shift, plan.raw.lists);
    const t = plan.totals;
    modes[key] = {
      urgent: t.urgent,
      mass: t.mass,
      time: t.time,
      lists: plan.trucks.map((tr) => tr.planned.map((p) => p.id)),
      completed: plan.trucks.map((tr) => tr.completed.map((c) => c.id)),
      deferredUrgent: plan.deferred.filter((d) => d.urgent).map((d) => d.id),
      optimal: t.urgent === ref.urgent && t.mass === ref.mass && t.time === ref.time,
      gap: {
        urgent: t.urgent - ref.urgent,
        mass: Math.round((t.mass - ref.mass) * 100) / 100,
        time: Math.round((t.time - ref.time) * 100) / 100,
      },
      violations: check.violations,
      duplicates: check.duplicates,
      ms: timed.ms,
      repeats: timed.repeats,
    };
  }
  const gapBC = shift.trucks.length > 1 ? explainModeGap(shift, plans.B, plans.C) : null;
  return {
    id,
    title,
    ...extra,
    input,
    explainBC: gapBC ? gapBC.lines : null,
    trucks: shift.trucks.map((t) => ({ id: t.id, massLimit: t.massLimit, timeLimit: t.timeLimit })),
    reference: {
      urgent: ref.urgent,
      mass: ref.mass,
      time: ref.time,
      lists: ref.lists,
      optimalCount: ref.optimalCount,
      feasibleCount: ref.feasibleCount,
      enumerated: ref.enumerated,
      ms: refTimed.ms,
    },
    modes,
  };
}

export function scenarioList() {
  const index = readJson('data/experiment/index.json');
  const out = [];
  for (const entry of index.shifts) {
    const base = readJson(entry.file);
    for (const r of buildRuns(base)) {
      const id = `${entry.key}-${r.run}`;
      out.push({
        id,
        shift: entry.key,
        run: r.run,
        title: `${base.name} · ${RUN_TITLES[r.run]}${r.fixed ? ` (${r.fixed.pointId} выполнена ${r.fixed.truckId === 'M1' ? 'М1' : 'М2'})` : ''}`,
        input: r.input,
        fixed: r.fixed ?? null,
        note: base.note,
      });
    }
  }
  return out;
}

function controlComparisons() {
  const one = readJson('data/presets/control-one-truck.json');
  const two = readJson('data/presets/control-two-trucks.json');
  const challenge = readJson('data/presets/challenge-45-35.json');
  const trap = readJson('data/presets/sequential-trap.json');
  const broken = setTruckLimit(markCompleted(two, 'A', 'M1', FIXED_AT), 'M2', 'timeLimit', 25);
  return [
    evaluate('K1', 'стр. 12 · одна машина 45 кг / 35 мин: порядок A, B, C, D против оптимума', challenge),
    evaluate('K2', 'стр. 12 · одна машина 50 кг / 35 мин: смена, где оба способа равны', one),
    evaluate('K3', 'стр. 13 · контрольная смена двух машин (30/20 и 45/35)', two),
    evaluate('K4', 'стр. 13 · поломка после старта: A выполнена М1, лимит М2 35 → 25 мин', broken),
    evaluate('K5', 'стр. 13 · свой пример: раздельный порядок теряет срочную точку', trap),
  ];
}

function summarize(scenarios) {
  const modes = {};
  for (const key of MODES) {
    const rows = scenarios.map((s) => s.modes[key]);
    modes[key] = {
      optimal: rows.filter((r) => r.optimal).length,
      violations: rows.reduce((a, r) => a + r.violations.length, 0),
      duplicates: rows.reduce((a, r) => a + r.duplicates, 0),
      lostUrgent: rows.reduce((a, r) => a - Math.min(0, r.gap.urgent), 0),
      lostMass: Math.round(rows.reduce((a, r) => a + (r.gap.urgent === 0 ? Math.max(0, -r.gap.mass) : 0), 0) * 100) / 100,
      medianMs: median(rows.map((r) => r.ms)),
    };
  }
  return { runs: scenarios.length, modes };
}

/* ------------------------------------------------------------- разбор проигрышей B */

function analyzeSequentialLoss(s) {
  const b = s.modes.B;
  const c = s.modes.C;
  if (b.optimal) return null;
  const byId = new Map(s.input.points.map((p) => [p.id, p]));
  const servedB = new Set([...b.lists.flat(), ...b.completed.flat()]);
  const servedC = new Set([...c.lists.flat(), ...c.completed.flat()]);
  const onlyC = [...servedC].filter((id) => !servedB.has(id));
  const onlyB = [...servedB].filter((id) => !servedC.has(id));
  // «Потерянная» срочная точка — только если у B срочных действительно меньше.
  const lostUrgent = b.urgent < c.urgent ? onlyC.filter((id) => byId.get(id).fill >= 85) : [];
  // точки, которые М2 забрала в режиме B, хотя в совместном плане их везёт М1
  const intercepted = b.lists[1].filter((id) => c.lists[0].includes(id));
  return { lostUrgent, onlyB, onlyC, intercepted };
}

const signed = (v, unit = '') => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${n(Math.abs(v))}${unit}`;

function describe(lists, completed) {
  return lists
    .map((ids, i) => {
      const done = completed[i].map((x) => `${x}✓`);
      const all = [...done, ...ids];
      return `М${i + 1}: ${all.length ? all.join(' + ') : '—'}`;
    })
    .join(' · ');
}

/* ------------------------------------------------------------- вывод */

function csv(scenarios, controls) {
  const head = [
    'сценарий',
    'группа',
    'режим',
    'ожид_срочные',
    'ожид_масса_кг',
    'ожид_время_мин',
    'факт_срочные',
    'факт_масса_кг',
    'факт_время_мин',
    'план_М1',
    'план_М2',
    'оптимален',
    'разница_срочные',
    'разница_кг',
    'разница_мин',
    'нарушения_лимитов',
    'повторные_назначения',
    'время_расчёта_мс',
  ];
  const rows = [head.join(';')];
  const push = (s, group) => {
    for (const key of MODES) {
      const m = s.modes[key];
      const plan = (i) => [...(m.completed[i] ?? []).map((x) => `${x}✓`), ...(m.lists[i] ?? [])].join('+') || '—';
      rows.push(
        [
          s.id,
          group,
          key,
          s.reference.urgent,
          n(s.reference.mass),
          n(s.reference.time),
          m.urgent,
          n(m.mass),
          n(m.time),
          plan(0),
          m.lists.length > 1 ? plan(1) : '',
          m.optimal ? 'да' : 'нет',
          m.gap.urgent,
          n(m.gap.mass),
          n(m.gap.time),
          m.violations.length,
          m.duplicates,
          m.ms.toFixed(4).replace('.', ','),
        ].join(';'),
      );
    }
  };
  scenarios.forEach((s) => push(s, 'эксперимент'));
  controls.forEach((s) => push(s, 'контроль'));
  return '﻿' + rows.join('\n') + '\n';
}

function report(scenarios, controls, summary, meta) {
  const L = [];
  const modeName = (k) => `${k} — ${ALGORITHMS[k].title}`;
  const metric = (x) => `${x.urgent} срочн. · ${n(x.mass)} кг · ${n(x.time)} мин`;
  L.push('# Сравнительный эксперимент: когда раздельное планирование двух рейсов теряет срочную точку');
  L.push('');
  L.push(`Сформировано: ${meta.generatedAt} · Node.js ${meta.node} · весь прогон ${meta.totalMs} мс · команда: \`npm run experiment\``);
  L.push('');
  L.push('Файл создаётся скриптом `experiments/run-experiment.js`; правки вручную будут перезаписаны.');
  L.push('');
  L.push('## Режимы');
  L.push('');
  for (const k of MODES) L.push(`- **${modeName(k)}.** ${ALGORITHMS[k].description}`);
  L.push('- **Эталон — полный перебор** (`experiments/bruteforce.js`, не использует код `src/core`): для каждой свободной точки 3 варианта — пропустить, М1, М2; проверяются оба лимита каждой машины с учётом выполненных заездов.');
  L.push('');
  L.push('Планы сравниваются с эталоном по срочным точкам, массе и времени — в этом порядке. Нарушения лимитов и повторные назначения проверяет отдельная функция `verifyPlan` эталонного модуля.');
  L.push('');
  L.push('## Итог по 12 сценариям');
  L.push('');
  L.push('| Режим | Оптимальных из 12 | Нарушений лимитов | Повторных назначений | Потеряно срочных точек | Недовезено при равной срочности, кг | Медианное время расчёта, мс |');
  L.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const k of MODES) {
    const m = summary.modes[k];
    L.push(`| ${modeName(k)} | **${m.optimal}** | ${m.violations} | ${m.duplicates} | ${m.lostUrgent} | ${n(m.lostMass)} | ${m.medianMs.toFixed(4)} |`);
  }
  L.push('');
  L.push('## Смены');
  L.push('');
  const index = readJson('data/experiment/index.json');
  for (const e of index.shifts) {
    const base = readJson(e.file);
    L.push(`### ${base.name}`);
    L.push('');
    L.push(`${base.note} Входной файл: \`${e.file}\`.`);
    L.push('');
    L.push(`Машины: ${base.trucks.map((t, i) => `М${i + 1} — ${n(t.massLimit)} кг / ${n(t.timeLimit)} мин`).join('; ')}.`);
    L.push('');
    L.push('| ID | Точка | Материал | Заполнение, % | Партия, кг | Заезд, мин | Срочная |');
    L.push('|---|---|---|---:|---:|---:|:---:|');
    for (const p of base.points) {
      L.push(`| ${p.id} | ${p.name} | ${p.material} | ${n(p.fill)} | ${n(p.mass)} | ${n(p.time)} | ${p.fill >= 85 ? 'да' : ''} |`);
    }
    L.push('');
  }
  L.push('## Результаты: одна строка — сценарий и режим');
  L.push('');
  L.push('Ожидаемый итог — эталон полного перебора; входы каждого сценария — `experiments/results/inputs/<сценарий>.json`, эталоны — `experiments/results/reference/<сценарий>.json`, все строки — `results.csv`.');
  L.push('');
  L.push('| Сценарий | Режим | Ожидаемо (эталон) | Факт | План | Оптимален | Δ срочн. | Δ кг | Δ мин | Нарушения | Время, мс |');
  L.push('|---|:---:|---|---|---|:---:|---:|---:|---:|---:|---:|');
  for (const s of scenarios) {
    for (const k of MODES) {
      const m = s.modes[k];
      L.push(
        `| ${s.id} | ${k} | ${metric(s.reference)} | ${metric(m)} | ${describe(m.lists, m.completed)} | ${m.optimal ? '✅' : '❌'} | ${m.gap.urgent} | ${n(m.gap.mass)} | ${n(m.gap.time)} | ${m.violations.length + m.duplicates} | ${m.ms.toFixed(4)} |`,
      );
    }
  }
  L.push('');
  L.push('Сценарии:');
  L.push('');
  for (const s of scenarios) {
    L.push(`- **${s.id}** — ${s.title}. Лимиты: ${s.trucks.map((t, i) => `М${i + 1} ${n(t.massLimit)} кг / ${n(t.timeLimit)} мин`).join(', ')}. Эталон: ${s.reference.optimalCount} оптимальных из ${s.reference.feasibleCount} допустимых (перебрано ${s.reference.enumerated}).`);
  }
  L.push('');
  L.push('## Где раздельный выбор (B) проиграл');
  L.push('');
  L.push('Объяснение строится функцией `explainModeGap` (`src/core/explain.js`) из данных сценария: что М2 забрала первой, какая точка осталась без машины и какой лимит какой машины ей мешает, какие точки доступны только одной машине.');
  L.push('');
  const losses = scenarios.map((s) => ({ s, a: analyzeSequentialLoss(s) })).filter((x) => x.a);
  for (const { s, a } of losses) {
    const b = s.modes.B;
    const c = s.modes.C;
    const pts = new Map(s.input.points.map((p) => [p.id, p]));
    const nm = (id) => `${id} (${pts.get(id).name}, ${n(pts.get(id).fill)} %)`;
    const why = a.lostUrgent.length
      ? `на ${c.urgent - b.urgent} срочную меньше — без машины остаётся ${a.lostUrgent.map(nm).join(', ')}`
      : `срочных столько же (${b.urgent}), но недовезено ${n(-b.gap.mass)} кг`;
    L.push(`- **${s.id}**: B = ${describe(b.lists, b.completed)} → ${metric(b)}; C = ${describe(c.lists, c.completed)} → ${metric(c)}. Итог: ${why}.`);
    for (const line of s.explainBC ?? []) L.push(`  - ${line}`);
  }
  L.push('');
  const key = losses.find((x) => x.s.id === 'S4-R1') ?? losses.find((x) => x.a.lostUrgent.length);
  if (key) {
    const { s } = key;
    const b = s.modes.B;
    const c = s.modes.C;
    const r = s.reference;
    L.push(`### Подробный разбор контрпримера: ${s.id}`);
    L.push('');
    L.push(`Вход: \`data/experiment/S4-counterexample.json\` (копия — \`experiments/results/inputs/${s.id}.json\`). Все пять точек заполнены на 90 %. Лимиты: ${s.trucks.map((t, i) => `М${i + 1} — ${n(t.massLimit)} кг / ${n(t.timeLimit)} мин`).join('; ')}.`);
    L.push('');
    L.push('| Точка | кг | мин | М1 (25 кг / 10 мин) | М2 (40 кг / 25 мин) |');
    L.push('|---|---:|---:|---|---|');
    const [t1, t2] = s.trucks;
    for (const p of s.input.points) {
      const fit = (t) => (p.mass <= t.massLimit && p.time <= t.timeLimit ? 'помещается' : `нет: ${[p.mass > t.massLimit ? `${n(p.mass)} > ${n(t.massLimit)} кг` : '', p.time > t.timeLimit ? `${n(p.time)} > ${n(t.timeLimit)} мин` : ''].filter(Boolean).join(', ')}`);
      L.push(`| ${p.id} | ${n(p.mass)} | ${n(p.time)} | ${fit(t1)} | ${fit(t2)} |`);
    }
    L.push('');
    L.push(`1. **Режим B** сначала строит лучший собственный рейс М2: ${b.lists[1].join(' + ') || '—'} — две срочные, 40 кг. Для одной М2 это оптимум (K+M или M+N тоже дают две срочные, но меньше массы; три срочные не помещаются в 40 кг).`);
    L.push(`2. Первой машине остаются M, N (11 мин > 10 мин) и P (45 кг > 25 кг) — ни одна не помещается. Итог B: ${metric(b)}.`);
    L.push(`3. **Режим C** отдаёт K первой машине — K может забрать любая машина, — а М2 тратит своё время на M, одиннадцатиминутный заезд, доступный только ей: ${describe(c.lists, c.completed)} → ${metric(c)}.`);
    L.push(`4. Разница: **${signed(c.urgent - b.urgent)} срочная точка (M)**, ${signed(c.mass - b.mass, ' кг')}, ${signed(c.time - b.time, ' мин')} суммарного времени.`);
    L.push(`5. **Независимый перебор** (\`node experiments/bruteforce-cli.js experiments/results/inputs/${s.id}.json\`) перебрал все назначения «пропустить / М1 / М2» (3⁵ = ${r.enumerated}), допустимых — ${r.feasibleCount}, оптимум — ${metric(r)}; таких оптимальных назначений ${r.optimalCount} (K или L у М1, M или N у М2). Режим A на этой смене тоже оптимален: обход по ID случайно отдаёт K первой машине.`);
    L.push('');
  }
  L.push('## Контрольные сравнения со стр. 12–13');
  L.push('');
  L.push('| № | Условие | Эталон | A | B | C |');
  L.push('|---|---|---|---|---|---|');
  for (const k of controls) {
    const cell = (key) => `${describe(k.modes[key].lists, k.modes[key].completed)} → ${metric(k.modes[key])} ${k.modes[key].optimal ? '✅' : '❌'}`;
    L.push(`| ${k.id} | ${k.title} | ${metric(k.reference)} | ${cell('A')} | ${cell('B')} | ${cell('C')} |`);
  }
  L.push('');
  const k5 = controls.find((k) => k.id === 'K5');
  if (k5) {
    L.push(`**Свой пример (K5).** Вход: \`data/presets/sequential-trap.json\`. Раздельно (сначала М2): ${describe(k5.modes.B.lists, k5.modes.B.completed)} → ${metric(k5.modes.B)}. Совместно: ${describe(k5.modes.C.lists, k5.modes.C.completed)} → ${metric(k5.modes.C)}. Разница: ${signed(k5.modes.C.urgent - k5.modes.B.urgent)} срочная (Z), ${signed(k5.modes.C.mass - k5.modes.B.mass, ' кг')}, ${signed(k5.modes.C.time - k5.modes.B.time, ' мин')}: в режиме B М2 забирает X — единственную точку, которая помещается в М1 (15 кг / 15 мин), и М1 уезжает пустой.`);
    L.push('');
  }
  L.push('## Как повторить');
  L.push('');
  L.push('```bash');
  L.push('npm run experiment                                        # все сценарии, этот отчёт и CSV');
  L.push('node experiments/run-experiment.js --only S2-R1           # одна строка');
  L.push('node experiments/run-experiment.js --only S4-R1 --set M1.timeLimit=11   # та же строка после изменения одного параметра');
  L.push('node experiments/run-experiment.js --only S3-R1 --set D.fill=85         # изменение показания точки');
  L.push('node experiments/run-experiment.js --input my-shift.json  # своя или изменённая смена: R1–R3');
  L.push('node experiments/bruteforce-cli.js experiments/results/inputs/S2-R1.json   # только эталон');
  L.push('```');
  L.push('');
  L.push('В интерфейсе: вкладка «Сравнение A · B · C» → «Открыть» у строки → изменить лимит или показания → «Пересчитать» → вкладка «Сравнение» показывает A, B, C и эталон для нового входа.');
  L.push('');
  return L.join('\n');
}

function printScenario(s) {
  const metric = (x) => `${x.urgent} срочн., ${n(x.mass)} кг, ${n(x.time)} мин`;
  console.log(`\n${s.id} — ${s.title}`);
  console.log(`  эталон: ${metric(s.reference)} · оптимальных ${s.reference.optimalCount} из ${s.reference.feasibleCount}`);
  for (const k of MODES) {
    const m = s.modes[k];
    console.log(
      `  ${k}: ${describe(m.lists, m.completed).padEnd(28)} ${metric(m).padEnd(30)} ${m.optimal ? 'оптимален' : 'НЕ оптимален'} · нарушений ${m.violations.length + m.duplicates} · ${m.ms.toFixed(4)} мс`,
    );
  }
}

function printGap(s) {
  if (!s.explainBC) return;
  console.log('  Почему B хуже C:');
  for (const line of s.explainBC) console.log(`    ${line}`);
}

/* ------------------------------------------------------------- запуск */

/** --set М2.timeLimit=30 | --set C.fill=85 — изменить один параметр входа (лимит машины или поле точки). */
function applySets(input) {
  let out = structuredClone(input);
  args.forEach((a, i) => {
    if (a !== '--set') return;
    const [lhs, raw] = String(args[i + 1] ?? '').split('=');
    const [who, field] = lhs.split('.');
    const value = Number(String(raw).replace(',', '.'));
    const truck = out.trucks.find((t) => t.id.toUpperCase() === who.toUpperCase());
    const point = out.points.find((p) => p.id === who);
    if (truck) out = setTruckLimit(out, truck.id, field, value);
    else if (point) point[field] = value;
    else {
      console.error(`--set: нет машины или точки «${who}»`);
      process.exit(1);
    }
    console.log(`Изменено: ${who}.${field} = ${raw}`);
  });
  return out;
}

function main() {
  const input = opt('--input');
  if (input) {
    const base = readJson(input);
    base.completed ??= [];
    const only = opt('--run');
    for (const r of buildRuns(applySets(base))) {
      if (only && r.run !== only) continue;
      const res = evaluate(`${base.name ?? 'смена'}-${r.run}`, RUN_TITLES[r.run], r.input);
      printScenario(res);
      printGap(res);
    }
    return;
  }

  const list = scenarioList();
  const only = opt('--only');
  if (only) {
    const sc = list.find((s) => s.id === only);
    if (!sc) {
      console.error(`Нет сценария ${only}. Доступны: ${list.map((s) => s.id).join(', ')}`);
      process.exit(1);
    }
    const changed = args.includes('--set') ? applySets(sc.input) : sc.input;
    const res = evaluate(sc.id, sc.title + (changed !== sc.input ? ' · вход изменён' : ''), changed, { shift: sc.shift, run: sc.run });
    printScenario(res);
    printGap(res);
    return;
  }

  const startedAll = performance.now();
  const scenarios = list.map((sc) =>
    evaluate(sc.id, sc.title, sc.input, { shift: sc.shift, run: sc.run, fixed: sc.fixed, note: sc.note }),
  );
  const controls = controlComparisons();
  const summary = summarize(scenarios);
  const meta = {
    generatedAt: new Date().toISOString(),
    node: process.versions.node,
    totalMs: Math.round(performance.now() - startedAll),
    command: 'npm run experiment',
  };

  mkdirSync(join(outDir, 'inputs'), { recursive: true });
  mkdirSync(join(outDir, 'reference'), { recursive: true });
  for (const s of [...scenarios, ...controls]) {
    writeFileSync(join(outDir, 'inputs', `${s.id}.json`), JSON.stringify(s.input, null, 2) + '\n');
    writeFileSync(join(outDir, 'reference', `${s.id}.json`), JSON.stringify(s.reference, null, 2) + '\n');
  }
  writeFileSync(join(outDir, 'results.csv'), csv(scenarios, controls));
  writeFileSync(
    join(outDir, 'results.json'),
    JSON.stringify({ ...meta, summary, scenarios, controls }, null, 2) + '\n',
  );
  writeFileSync(join(outDir, 'report.md'), report(scenarios, controls, summary, meta));

  scenarios.forEach((s) => {
    printScenario(s);
    printGap(s);
  });
  console.log('\nИтог по 12 сценариям:');
  for (const k of MODES) {
    const m = summary.modes[k];
    console.log(`  ${k}: оптимальных ${m.optimal}/${summary.runs}, нарушений ${m.violations}, повторов ${m.duplicates}, потеряно срочных ${m.lostUrgent}`);
  }
  console.log(`\nФайлы: experiments/results/{report.md, results.csv, results.json, inputs/, reference/}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
