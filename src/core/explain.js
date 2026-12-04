// Объяснение плана: почему выбраны именно эти точки.
//  • воронка критериев — сколько допустимых вариантов осталось после каждого правила;
//  • ближайшие альтернативы и критерий, на котором каждая проиграла;
//  • почему нельзя взять ещё одну срочную точку (какой лимит превышен);
//  • для отложенных точек — какой лимит какой машины мешает добавить их в готовый план.

import { compareOutcomes, lostOn, sortIds } from './compare.js';
import { prepareState } from './planner.js';
import { fromUnits } from './units.js';

export const FUNNEL_LIMIT = 300000; // до (k+1)^n вариантов перебираем для наглядной воронки

/** Перечисляет все допустимые назначения свободных точек (для воронки и альтернатив). */
export function enumerateFeasible(items, caps, limit = FUNNEL_LIMIT) {
  const k = caps.length;
  const n = items.length;
  if ((k + 1) ** n > limit) return null;
  const out = [];
  const rem = caps.map((c) => ({ ...c }));
  const choice = new Array(n).fill(-1);
  let u = 0;
  let m = 0;
  let t = 0;
  const rec = (i) => {
    if (i === n) {
      const lists = Array.from({ length: k }, () => []);
      choice.forEach((c, idx) => {
        if (c >= 0) lists[c].push(items[idx].id);
      });
      out.push({ urgent: u, mass: m, time: t, lists: lists.map(sortIds) });
      return;
    }
    const it = items[i];
    rec(i + 1);
    for (let tr = 0; tr < k; tr += 1) {
      if (rem[tr].mass >= it.mass && rem[tr].time >= it.time) {
        rem[tr].mass -= it.mass;
        rem[tr].time -= it.time;
        u += it.urgent ? 1 : 0;
        m += it.mass;
        t += it.time;
        choice[i] = tr;
        rec(i + 1);
        choice[i] = -1;
        u -= it.urgent ? 1 : 0;
        m -= it.mass;
        t -= it.time;
        rem[tr].mass += it.mass;
        rem[tr].time += it.time;
      }
    }
  };
  rec(0);
  return out;
}

/** Воронка критериев и ближайшие альтернативы для плана режима C. */
export function decisionFunnel(shift, plan, { alternatives = 5 } = {}) {
  const { items, caps } = prepareState(shift);
  const all = enumerateFeasible(items, caps);
  if (!all) return null;
  const doneUrgent = plan.trucks.reduce((s, t) => s + t.completed.filter((c) => c.urgent).length, 0);
  const doneMass = plan.trucks.reduce((s, t) => s + t.completedMass, 0);
  const doneTime = plan.trucks.reduce((s, t) => s + t.completedTime, 0);

  const maxUrgent = Math.max(...all.map((o) => o.urgent));
  const s1 = all.filter((o) => o.urgent === maxUrgent);
  const maxMass = Math.max(...s1.map((o) => o.mass));
  const s2 = s1.filter((o) => o.mass === maxMass);
  const minTime = Math.min(...s2.map((o) => o.time));
  const s3 = s2.filter((o) => o.time === minTime);

  const sorted = [...all].sort(compareOutcomes);
  const best = sorted[0];
  const seen = new Set();
  const alts = [];
  for (const o of sorted) {
    const key = o.lists.map((l) => l.join('+')).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    alts.push({
      lists: o.lists,
      urgent: o.urgent + doneUrgent,
      mass: fromUnits(o.mass) + doneMass,
      time: fromUnits(o.time) + doneTime,
      chosen: o === best,
      lostOn: o === best ? null : lostOn(o, best),
    });
    if (alts.length >= alternatives + 1) break;
  }

  return {
    total: all.length,
    stages: [
      { key: 'feasible', label: 'Допустимые варианты', count: all.length, value: null },
      { key: 'urgent', label: 'Максимум срочных', count: s1.length, value: maxUrgent + doneUrgent },
      { key: 'mass', label: 'Максимум массы', count: s2.length, value: fromUnits(maxMass) + doneMass },
      { key: 'time', label: 'Минимум времени', count: s3.length, value: fromUnits(minTime) + doneTime },
      { key: 'alpha', label: 'Правило равенства', count: 1, value: null },
    ],
    alternatives: alts,
  };
}

/**
 * Почему в план нельзя взять ещё одну срочную точку: перебираем наборы из
 * (число срочных в плане + 1) свободных срочных точек и для каждого ищем
 * распределение по машинам с наименьшим превышением лимитов.
 */
export function whyNotMoreUrgent(shift, plan, { top = 3 } = {}) {
  const { items, caps, trucks } = prepareState(shift);
  const plannedIds = new Set(plan.trucks.flatMap((t) => t.planned.map((p) => p.id)));
  const freeUrgent = items.filter((it) => it.urgent);
  const plannedUrgent = freeUrgent.filter((it) => plannedIds.has(it.id)).length;
  const size = plannedUrgent + 1;
  if (freeUrgent.length < size) {
    return { allUrgentPlanned: true, target: size, sets: [] };
  }
  const combos = [];
  const pick = [];
  // бюджет: наборы × распределения по машинам — чтобы объяснение не тормозило на больших сменах
  const LIMIT = Math.max(1, Math.floor(200000 / caps.length ** size));
  const rec = (start) => {
    if (combos.length >= LIMIT) return;
    if (pick.length === size) {
      combos.push([...pick]);
      return;
    }
    for (let i = start; i < freeUrgent.length; i += 1) {
      pick.push(freeUrgent[i]);
      rec(i + 1);
      pick.pop();
    }
  };
  rec(0);

  const k = caps.length;
  const results = combos.map((combo) => {
    let bestSplit = null;
    const total = k ** combo.length;
    for (let code = 0; code < total; code += 1) {
      let c = code;
      const mass = new Array(k).fill(0);
      const time = new Array(k).fill(0);
      const lists = Array.from({ length: k }, () => []);
      for (const it of combo) {
        const tr = c % k;
        c = Math.floor(c / k);
        mass[tr] += it.mass;
        time[tr] += it.time;
        lists[tr].push(it.id);
      }
      let score = 0;
      const perTruck = trucks.map((t, tr) => {
        const overMass = Math.max(0, mass[tr] - caps[tr].mass) * (lists[tr].length ? 1 : 0);
        const overTime = Math.max(0, time[tr] - caps[tr].time) * (lists[tr].length ? 1 : 0);
        score += overMass / Math.max(1, t.limitMassU) + overTime / Math.max(1, t.limitTimeU);
        return {
          truckId: t.id,
          truckName: t.name,
          ids: sortIds(lists[tr]),
          mass: fromUnits(mass[tr]),
          time: fromUnits(time[tr]),
          freeMass: fromUnits(caps[tr].mass),
          freeTime: fromUnits(caps[tr].time),
          overMass: fromUnits(overMass),
          overTime: fromUnits(overTime),
        };
      });
      if (!bestSplit || score < bestSplit.score) bestSplit = { score, perTruck };
    }
    return {
      ids: sortIds(combo.map((it) => it.id)),
      feasible: bestSplit.score === 0,
      score: bestSplit.score,
      split: bestSplit.perTruck.filter((p) => p.ids.length > 0),
    };
  });
  results.sort((a, b) => a.score - b.score || a.ids.join().localeCompare(b.ids.join()));
  return { allUrgentPlanned: false, target: size, sets: results.slice(0, top), checked: combos.length, truncated: combos.length >= LIMIT };
}

/** Короткое текстовое пояснение, почему отложенную точку нельзя добавить в план. */
export function describeBlockers(deferredPoint, { fleet = true } = {}) {
  const parts = deferredPoint.blockers.map((b) => {
    if (b.locked) return `${fleet ? b.truckName + ': ' : ''}превышен лимит выполненными заездами — добавление запрещено`;
    const reasons = [];
    if (b.massShort > 0) reasons.push(`масса — нужно ${fmt(deferredPoint.mass)} кг, свободно ${fmt(Math.max(0, b.freeMass))}`);
    if (b.timeShort > 0) reasons.push(`время — нужно ${fmt(deferredPoint.time)} мин, свободно ${fmt(Math.max(0, b.freeTime))}`);
    if (reasons.length === 0) return `${fleet ? b.truckName + ': ' : ''}помещается`;
    return `${fleet ? b.truckName + ': ' : ''}${reasons.join('; ')}`;
  });
  return parts.join(' · ');
}

export function fmt(value) {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded).replace('.', ',');
}
