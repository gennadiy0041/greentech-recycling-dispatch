// Точная арифметика: килограммы и минуты переводятся в целые сотые доли.
// 0.1 + 0.2 в float не равно 0.3, поэтому сравнения с лимитами идут только в целых числах.

export const SCALE = 100;

export function toUnits(value) {
  return Math.round(Number(value) * SCALE);
}

export function fromUnits(units) {
  return units / SCALE;
}

export function hasAtMostTwoDecimals(value) {
  return Math.abs(value * SCALE - Math.round(value * SCALE)) < 1e-7;
}

export function sumUnits(list, pick) {
  let total = 0;
  for (const item of list) total += pick(item);
  return total;
}
