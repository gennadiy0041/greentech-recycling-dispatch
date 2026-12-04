// Базовые режимы для сравнительного эксперимента (стр. 12 и 14 задания).

import { compareIds, sortIds } from './compare.js';
import { solveOptimal } from './solver.js';

const sumOf = (items, ids, key) => {
  const set = new Set(ids);
  return items.reduce((acc, it) => (set.has(it.id) ? acc + (key === 'urgent' ? Number(it.urgent) : it[key]) : acc), 0);
};

const outcome = (items, lists, nodes = 0) => {
  const all = lists.flat();
  return {
    urgent: sumOf(items, all, 'urgent'),
    mass: sumOf(items, all, 'mass'),
    time: sumOf(items, all, 'time'),
    lists: lists.map(sortIds),
    nodes,
  };
};

/**
 * Режим A — «по порядку ID»: точки обходятся по алфавиту ID, каждая отдаётся
 * первой машине (по номеру), у которой хватает обоих оставшихся лимитов.
 * Для одной машины это базовый алгоритм со стр. 12 («берёт очередную точку, если оба лимита позволяют»).
 */
export function solveGreedyById(items, caps) {
  const order = [...items].sort((a, b) => compareIds(a.id, b.id));
  const rem = caps.map((c) => ({ mass: c.mass, time: c.time }));
  const lists = caps.map(() => []);
  for (const it of order) {
    for (let t = 0; t < rem.length; t += 1) {
      if (rem[t].mass >= it.mass && rem[t].time >= it.time) {
        rem[t].mass -= it.mass;
        rem[t].time -= it.time;
        lists[t].push(it.id);
        break;
      }
    }
  }
  return outcome(items, lists, order.length);
}

/**
 * Режим B — «раздельно»: сначала лучший собственный рейс второй машины,
 * затем лучший рейс первой по оставшимся точкам. Каждый рейс — по правилам кейса.
 * Для одной машины совпадает с точным решением.
 */
export function solveSequential(items, caps) {
  if (caps.length < 2) return solveOptimal(items, caps);
  const lists = caps.map(() => []);
  let pool = [...items];
  let nodes = 0;
  for (let t = caps.length - 1; t >= 0; t -= 1) {
    const single = solveOptimal(pool, [caps[t]]);
    nodes += single.nodes;
    lists[t] = single.lists[0];
    const taken = new Set(single.lists[0]);
    pool = pool.filter((it) => !taken.has(it.id));
  }
  return outcome(items, lists, nodes);
}
