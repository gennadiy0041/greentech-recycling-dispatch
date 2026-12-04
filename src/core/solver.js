// Режим C — точная совместная оптимизация рейсов (одна или две машины).
//
// Метод ветвей и границ. Точки перебираются в порядке ID, у каждой ветви
// «М1 → М2 → пропустить». В таком порядке обход встречает наборы точек по
// алфавиту их списков ID, поэтому первый найденный план с лучшими
// (срочные, масса, время) — уже нужный по правилу равенства. Всё, что не
// строго лучше найденного, отсекается: это убирает перебор одинаковых по итогу
// распределений между машинами. Стартовая граница — быстрый жадный план.
// Точность проверяется независимым полным перебором (experiments/bruteforce.js).

import { compareIds } from './compare.js';

/**
 * @param {{id:string, urgent:boolean, mass:number, time:number}[]} items — свободные точки, целые единицы
 * @param {{mass:number, time:number}[]} caps — остаток лимитов каждой машины (может быть ≤ 0)
 * @returns {{urgent:number, mass:number, time:number, lists:string[][], nodes:number}}
 */
export function solveOptimal(items, caps) {
  const order = [...items].sort((a, b) => compareIds(a.id, b.id));
  const n = order.length;
  const k = caps.length;
  const rem = caps.map((c) => ({ mass: c.mass, time: c.time }));
  const choice = new Array(n).fill(-1);

  let curUrgent = 0;
  let curMass = 0;
  let curTime = 0;
  let best = null; // лучший найденный план
  let nodes = 0;
  let exhausted = false; // бюджет исчерпан — план лучший из найденных, оптимальность не доказана
  const floor = greedyFloor(order, caps); // нижняя оценка оптимума: заведомо достижимый итог

  // ключ a строго лучше ключа b?
  const better = (u, m, t, b) => u > b.urgent || (u === b.urgent && (m > b.mass || (m === b.mass && t < b.time)));
  // оптимистичная оценка ветки строго хуже b? (время в ветке может только расти)
  const boundWorse = (u, m, t, b) => u < b.urgent || (u === b.urgent && (m < b.mass || (m === b.mass && t > b.time)));
  // ...или не лучше (для отсечения равных после того, как найден первый лучший план)
  const boundNotBetter = (u, m, t, b) => u < b.urgent || (u === b.urgent && (m < b.mass || (m === b.mass && t >= b.time)));

  const maxCount = (values, budget) => {
    values.sort((a, b) => a - b);
    let used = 0;
    let count = 0;
    for (const v of values) {
      if (used + v > budget) break;
      used += v;
      count += 1;
    }
    return count;
  };

  // Сколько массы можно набрать за время budgetTime при потолке budgetMass (дробный рюкзак,
  // точки уже упорядочены по «кг за минуту»). Целая часть — допустимая верхняя оценка.
  const fractionalMass = (sortedItems, budgetMass, budgetTime) => {
    let mass = 0;
    let left = budgetTime;
    for (const it of sortedItems) {
      if (left <= 0) break;
      if (it.time <= left) {
        mass += it.mass;
        left -= it.time;
      } else {
        mass += Math.floor((it.mass * left) / it.time);
        left = 0;
      }
    }
    return Math.min(mass, budgetMass);
  };

  // Верхняя оценка для точек i..n-1: учитываем только точки, которые ещё помещаются
  // хотя бы в одну машину, и весь свободный ресурс парка — масса и время.
  const upperBound = (i) => {
    let freeMass = 0;
    let freeTime = 0;
    for (const r of rem) {
      if (r.mass > 0) freeMass += r.mass;
      if (r.time > 0) freeTime += r.time;
    }
    const fitting = [];
    let fitMass = 0;
    let fitTime = 0;
    for (let j = i; j < n; j += 1) {
      const it = order[j];
      for (const r of rem) {
        if (r.mass >= it.mass && r.time >= it.time) {
          fitting.push(it);
          fitMass += it.mass;
          fitTime += it.time;
          break;
        }
      }
    }
    if (fitting.length === 0) return { urgent: curUrgent, mass: curMass };
    const urgentFit = fitting.filter((it) => it.urgent);
    const urgentMore = Math.min(
      maxCount(urgentFit.map((it) => it.mass), freeMass),
      maxCount(urgentFit.map((it) => it.time), freeTime),
    );
    let massMore = Math.min(fitMass, freeMass);
    if (fitTime > freeTime) {
      fitting.sort((a, b) => b.mass * a.time - a.mass * b.time);
      massMore = Math.min(massMore, fractionalMass(fitting, freeMass, freeTime));
    }
    return { urgent: curUrgent + urgentMore, mass: curMass + massMore };
  };

  const visit = (i) => {
    nodes += 1;
    if (nodes > NODE_BUDGET) {
      exhausted = true;
      return;
    }
    const ub = upperBound(i);
    if (boundWorse(ub.urgent, ub.mass, curTime, floor)) return;
    if (best && boundNotBetter(ub.urgent, ub.mass, curTime, best)) return;
    if (i === n) {
      if (!best || better(curUrgent, curMass, curTime, best)) {
        const lists = Array.from({ length: k }, () => []);
        for (let j = 0; j < n; j += 1) if (choice[j] >= 0) lists[choice[j]].push(order[j].id);
        best = { urgent: curUrgent, mass: curMass, time: curTime, lists };
      }
      return;
    }
    const it = order[i];
    for (let t = 0; t < k; t += 1) {
      const r = rem[t];
      if (r.mass >= it.mass && r.time >= it.time) {
        r.mass -= it.mass;
        r.time -= it.time;
        curUrgent += it.urgent ? 1 : 0;
        curMass += it.mass;
        curTime += it.time;
        choice[i] = t;
        visit(i + 1);
        choice[i] = -1;
        curUrgent -= it.urgent ? 1 : 0;
        curMass -= it.mass;
        curTime -= it.time;
        r.mass += it.mass;
        r.time += it.time;
      }
    }
    visit(i + 1); // точку пропускаем
  };

  visit(0);
  if (!best) best = { ...floorPlan(order, caps) };
  return { ...best, nodes, exact: !exhausted };
}

// Страховка: смена ограничена 16 точками (≈ 0,3 с в худшем найденном случае), бюджет — с запасом.
export const NODE_BUDGET = 4_000_000;

/**
 * Быстрый допустимый план для начальной границы: срочные и тяжёлые точки
 * раздаются машинам по очереди, каждая — туда, где после неё останется больше места.
 */
function greedyFloor(order, caps) {
  const { urgent, mass, time } = floorPlan(order, caps);
  return { urgent, mass, time };
}

function floorPlan(order, caps) {
  const rem = caps.map((c) => ({ mass: c.mass, time: c.time }));
  const lists = caps.map(() => []);
  const sorted = [...order].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.mass - a.mass || a.time - b.time);
  let urgent = 0;
  let mass = 0;
  let time = 0;
  for (const it of sorted) {
    let pick = -1;
    let slack = -Infinity;
    rem.forEach((r, t) => {
      if (r.mass >= it.mass && r.time >= it.time) {
        const s = Math.min(r.mass - it.mass, r.time - it.time);
        if (s > slack) {
          slack = s;
          pick = t;
        }
      }
    });
    if (pick < 0) continue;
    rem[pick].mass -= it.mass;
    rem[pick].time -= it.time;
    lists[pick].push(it.id);
    urgent += it.urgent ? 1 : 0;
    mass += it.mass;
    time += it.time;
  }
  return { urgent, mass, time, lists: lists.map((l) => [...l].sort(compareIds)) };
}
