#!/usr/bin/env node
// Эталон из консоли: node experiments/bruteforce-cli.js <смена.json>
import { readFileSync } from 'node:fs';
import { bruteForce } from './bruteforce.js';

const file = process.argv[2];
if (!file) {
  console.error('Использование: node experiments/bruteforce-cli.js <смена.json>');
  process.exit(1);
}
const shift = JSON.parse(readFileSync(file, 'utf8'));
shift.completed ??= [];
console.log(JSON.stringify(bruteForce(shift), null, 2));
