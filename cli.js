#!/usr/bin/env node
// Расчёт смены из командной строки — тот же код, что в интерфейсе.
//
//   node cli.js data/presets/control-two-trucks.json
//   node cli.js data/presets/control-two-trucks.json --done A:M1 --set M2.timeLimit=25
//   node cli.js data/presets/challenge-45-35.json --algo A
//
// --done ID:МАШИНА   отметить заезд выполненным (можно несколько раз)
// --set  МАШИНА.поле=значение   изменить лимит (massLimit или timeLimit)
// --algo A|B|C       режим расчёта (по умолчанию C — совместная оптимизация)
// --json             вывести план в JSON

import { readFileSync } from 'node:fs';
import {
  ALGORITHMS,
  describeBlockers,
  fmt,
  markCompleted,
  planShift,
  setTruckLimit,
  validateShift,
} from './src/core/index.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.match(/^--(done|set|algo)$/));
if (!file) {
  console.error('Использование: node cli.js <смена.json> [--done A:M1] [--set M2.timeLimit=25] [--algo C] [--json]');
  process.exit(1);
}

let input = JSON.parse(readFileSync(file, 'utf8'));
input.completed ??= [];
let algorithm = 'C';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--done') {
    const [pointId, truckId] = args[++i].split(':');
    input = markCompleted(input, pointId, truckId);
  } else if (args[i] === '--set') {
    const [lhs, value] = args[++i].split('=');
    const [truckId, field] = lhs.split('.');
    input = setTruckLimit(input, truckId, field, Number(value));
  } else if (args[i] === '--algo') {
    algorithm = args[++i].toUpperCase();
  }
}

const checked = validateShift(input);
if (!checked.ok) {
  console.error('Ошибки ввода:');
  for (const e of checked.errors) console.error(`  ${e.path}: ${e.message}`);
  process.exit(2);
}

const plan = planShift(checked.shift, { algorithm });
if (args.includes('--json')) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

const list = (items) => (items.length ? items.map((p) => p.id).join(' + ') : '—');
console.log(`\n${checked.shift.name} · режим ${algorithm}: ${ALGORITHMS[algorithm].title}\n`);
for (const t of plan.trucks) {
  console.log(`${t.name} (${t.id}) · лимит ${fmt(t.massLimit)} кг / ${fmt(t.timeLimit)} мин`);
  if (t.completed.length) console.log(`  выполнено:   ${list(t.completed)} · ${fmt(t.completedMass)} кг, ${fmt(t.completedTime)} мин`);
  console.log(`  план:        ${list(t.planned)} · ${fmt(t.plannedMass)} кг, ${fmt(t.plannedTime)} мин`);
  console.log(`  загрузка:    ${fmt(t.usedMass)} кг, ${fmt(t.usedTime)} мин · срочных ${t.urgent}`);
  if (t.locked) {
    console.log(`  ПРЕВЫШЕНИЕ:  ${fmt(t.overflowMass)} кг, ${fmt(t.overflowTime)} мин — новые заезды запрещены`);
  } else {
    console.log(`  остаток:     ${fmt(t.remainingMass)} кг, ${fmt(t.remainingTime)} мин`);
  }
}
console.log(`\nИтог: срочных ${plan.totals.urgent}, масса ${fmt(plan.totals.mass)} кг, время ${fmt(plan.totals.time)} мин`);
if (plan.noFeasibleVisits) console.log('Нет доступных заездов: ни одна свободная точка не помещается в оставшиеся лимиты.');
for (const d of plan.deferred) {
  console.log(`  отложена ${d.id}${d.urgent ? ' (срочная)' : ''}: ${describeBlockers(d, { fleet: plan.trucks.length > 1 })}`);
}
console.log('');
