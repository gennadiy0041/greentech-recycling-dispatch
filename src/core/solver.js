// Режим C — точная совместная оптимизация рейсов (одна или две машины).
//
// Метод ветвей и границ: каждая свободная точка получает одно из назначений
// «М1 / М2 / пропустить». Ветка отсекается, только если её оптимистическая
// оценка строго хуже лучшего найденного плана, поэтому результат точный
// (проверяется независимым полным перебором в experiments/bruteforce.js).

import { compareIds, compareOutcomes, sortIds } from './compare.js';

/**
 * @param {{id:string, urgent:boolean, mass:number, time:number}[]} items — свободные точки, целые единицы
 * @param {{mass:number, time:number}[]} caps — остаток лимитов каждой машины (может быть ≤ 0)
 * @returns {{urgent:number, mass:number, time:number, lists:string[][], nodes:number}}
 */
export function solveOptimal(items, caps) {
  // Сначала срочные и тяжёлые точки: хороший план находится раньше, отсечения сильнее.
  // На результат порядок не влияет — равные планы сравниваются явно (compareOutcomes).
  const order = [...items].sort(
    (a, b) => Number(b.urgent) - Number(a.urgent) || b.mass - a.mass || compareIds(a.id, b.id),
  );
  const n = order.length;
  const k = caps.length;
  const rem = caps.map((c) => ({ mass: c.mass, time: c.time }));
  const choice = new Array(n).fill(-1);

  let curUrgent = 0;
  let curMass = 0;
  let curTime = 0;
  let best = null;
  let nodes = 0;

  const snapshot = () => {
    const lists = Array.from({ length: k }, () => []);
    for (let i = 0; i < n; i += 1) if (choice[i] >= 0) lists[choice[i]].push(order[i].id);
    return { urgent: curUrgent, mass: curMass, time: curTime, lists: lists.map(sortIds) };
  };

  // Верхняя граница для точек i..n-1: учитываем только точки, которые ещё
  // помещаются хотя бы в одну машину, и суммарный свободный ресурс парка.
  const upperBound = (i) => {
    let freeMass = 0;
    let freeTime = 0;
    for (const r of rem) {
      if (r.mass > 0) freeMass += r.mass;
      if (r.time > 0) freeTime += r.time;
    }
    let fitMass = 0;
    const urgentMasses = [];
    const urgentTimes = [];
    for (let j = i; j < n; j += 1) {
      const it = order[j];
      let fits = false;
      for (const r of rem) {
        if (r.mass >= it.mass && r.time >= it.time) {
          fits = true;
          break;
        }
      }
      if (!fits) continue;
      fitMass += it.mass;
      if (it.urgent) {
        urgentMasses.push(it.mass);
        urgentTimes.push(it.time);
      }
    }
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
    const urgentMore = Math.min(maxCount(urgentMasses, freeMass), maxCount(urgentTimes, freeTime));
    return { urgent: curUrgent + urgentMore, mass: curMass + Math.min(fitMass, freeMass) };
  };

  const visit = (i) => {
    nodes += 1;
    if (best) {
      const ub = upperBound(i);
      if (ub.urgent < best.urgent) return;
      if (ub.urgent === best.urgent) {
        if (ub.mass < best.mass) return;
        if (ub.mass === best.mass && curTime > best.time) return;
      }
    }
    if (i === n) {
      const candidate = snapshot();
      if (!best || compareOutcomes(candidate, best) < 0) best = candidate;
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
  return { ...best, nodes };
}
