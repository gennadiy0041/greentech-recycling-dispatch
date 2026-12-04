// Контрольные прогоны из задания в декларативном виде: их показывает экран
// «Контрольные прогоны» и проверяет тест tests/checks-module.test.js.

import {
  markCompleted,
  parseShift,
  planShift,
  setTruckLimit,
  whyNotMoreUrgent,
} from '../core/index.js';

const ids = (truck) => truck.planned.map((p) => p.id).join('+') || '—';
const n = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
const lim = (s, truck, mass, time) =>
  setTruckLimit(setTruckLimit(s, truck, 'massLimit', mass), truck, 'timeLimit', time);
const AT = '2026-12-05T10:00:00+05:00';

export function buildControlRuns(presets) {
  const one = presets['control-one-truck'];
  const two = presets['control-two-trucks'];
  const challenge = presets['challenge-45-35'];
  const trap = presets['sequential-trap'];
  const runs = [];

  runs.push({
    key: 'p12-1',
    source: 'стр. 12 · контрольный прогон 1',
    title: 'Лимиты 50 кг и 35 минут',
    expected: 'A+B: две срочные точки, 50 кг, 35 минут. C нельзя добавить ни по весу, ни по времени: нужно ещё 25 кг грузоподъёмности и 15 минут.',
    preset: 'control-one-truck',
    state: one,
    run() {
      const p = planShift(parseShift(one));
      const c = p.deferred.find((d) => d.id === 'C');
      const b = c?.blockers[0];
      const pass =
        ids(p.trucks[0]) === 'A+B' && p.totals.urgent === 2 && p.totals.mass === 50 && p.totals.time === 35 && b?.massShort === 25 && b?.timeShort === 15;
      return {
        pass,
        actual: `${ids(p.trucks[0])}: ${p.totals.urgent} срочные, ${n(p.totals.mass)} кг, ${n(p.totals.time)} мин. C: нужно ${n(c.mass)} кг / ${n(c.time)} мин, свободно ${n(b.freeMass)} кг / ${n(b.freeTime)} мин — не хватает ${n(b.massShort)} кг и ${n(b.timeShort)} мин.`,
      };
    },
  });

  const s2 = lim(one, 'M1', 50, 30);
  runs.push({
    key: 'p12-2',
    source: 'стр. 12 · контрольный прогон 2',
    title: 'Сохранить 50 кг, сократить время до 30 минут',
    expected: 'A+D: одна срочная точка, 40 кг, 25 минут. A+C превышает лимит массы.',
    preset: 'control-one-truck',
    state: s2,
    run() {
      const shift = parseShift(s2);
      const p = planShift(shift);
      const ac = whyNotMoreUrgent(shift, p, { top: 5 }).sets.find((s) => s.ids.join('+') === 'A+C');
      const pass = ids(p.trucks[0]) === 'A+D' && p.totals.urgent === 1 && p.totals.mass === 40 && p.totals.time === 25 && ac?.split[0].overMass === 5;
      return {
        pass,
        actual: `${ids(p.trucks[0])}: ${p.totals.urgent} срочная, ${n(p.totals.mass)} кг, ${n(p.totals.time)} мин. A+C = ${n(ac.split[0].mass)} кг при лимите 50 — превышение ${n(ac.split[0].overMass)} кг.`,
      };
    },
  });

  const s3 = lim(one, 'M1', 50, 9);
  runs.push({
    key: 'p12-3',
    source: 'стр. 12 · контрольный прогон 3',
    title: 'Лимит времени 9 минут',
    expected: 'Нет доступных заездов. Итоги равны нулю, прежний план снят.',
    preset: 'control-one-truck',
    state: s3,
    run() {
      const p = planShift(parseShift(s3));
      const pass = p.noFeasibleVisits && p.totals.mass === 0 && p.totals.time === 0 && p.totals.urgent === 0;
      const shortest = Math.min(...p.deferred.map((d) => d.time));
      return { pass, actual: `План пуст: 0 срочных, 0 кг, 0 мин. Самый короткий заезд ${n(shortest)} мин > 9.` };
    },
  });

  const s4a = lim(markCompleted(one, 'A', 'M1', AT), 'M1', 50, 30);
  const s4b = lim(s4a, 'M1', 25, 30);
  runs.push({
    key: 'p12-4',
    source: 'стр. 12 · контрольный прогон 4',
    title: 'A+B → A выполнена → 30 минут → затем 25 кг',
    expected: 'После A остаётся 20 кг и 15 минут, подходит D: A+D = 40 кг и 25 минут. При 25 кг превышение 5 кг, новые точки не добавляются.',
    preset: 'control-one-truck',
    state: s4b,
    run() {
      const a = planShift(parseShift(s4a));
      const b = planShift(parseShift(s4b));
      const t = a.trucks[0];
      const pass =
        ids(t) === 'D' &&
        a.totals.mass === 40 &&
        a.totals.time === 25 &&
        t.massLimit - t.completedMass === 20 &&
        t.timeLimit - t.completedTime === 15 &&
        b.trucks[0].locked &&
        b.trucks[0].overflowMass === 5 &&
        b.trucks[0].planned.length === 0;
      return {
        pass,
        actual: `После A: свободно ${n(t.massLimit - t.completedMass)} кг / ${n(t.timeLimit - t.completedTime)} мин → A✓+${ids(t)} = ${n(a.totals.mass)} кг, ${n(a.totals.time)} мин. При 25 кг: превышение ${n(b.trucks[0].overflowMass)} кг, новых заездов ${b.trucks[0].planned.length}.`,
      };
    },
  });

  runs.push({
    key: 'p12-exp',
    source: 'стр. 12 · сравнение',
    title: 'Испытание 45 кг / 35 мин: порядок A, B, C, D против оптимума',
    expected: 'Базовый план A+D вывозит одну срочную точку; улучшенный B+C — две.',
    preset: 'challenge-45-35',
    state: challenge,
    run() {
      const shift = parseShift(challenge);
      const base = planShift(shift, { algorithm: 'A' });
      const best = planShift(shift, { algorithm: 'C' });
      const pass = ids(base.trucks[0]) === 'A+D' && base.totals.urgent === 1 && ids(best.trucks[0]) === 'B+C' && best.totals.urgent === 2;
      return {
        pass,
        actual: `Порядок ID: ${ids(base.trucks[0])} (${base.totals.urgent} срочн., ${n(base.totals.mass)} кг). Оптимум: ${ids(best.trucks[0])} (${best.totals.urgent} срочн., ${n(best.totals.mass)} кг).`,
      };
    },
  });

  runs.push({
    key: 'p12-eq',
    source: 'стр. 12 · сравнение',
    title: 'Смена, где оба способа равны: 50 кг / 35 мин',
    expected: 'Порядок A, B, C, D и оптимизация дают одинаковый план.',
    preset: 'control-one-truck',
    state: one,
    run() {
      const shift = parseShift(one);
      const base = planShift(shift, { algorithm: 'A' });
      const best = planShift(shift, { algorithm: 'C' });
      const pass = ids(base.trucks[0]) === ids(best.trucks[0]);
      return { pass, actual: `Порядок ID: ${ids(base.trucks[0])}; оптимум: ${ids(best.trucks[0])}.` };
    },
  });

  runs.push({
    key: 'p13-1',
    source: 'стр. 13 · контрольная смена',
    title: 'Две машины: М1 30 кг / 20 мин, М2 45 кг / 35 мин',
    expected: 'Первая забирает A, вторая — B и C. Три срочные точки, 75 кг. Загрузка и время каждой машины отдельно.',
    preset: 'control-two-trucks',
    state: two,
    run() {
      const p = planShift(parseShift(two));
      const [m1, m2] = p.trucks;
      const pass = ids(m1) === 'A' && ids(m2) === 'B+C' && p.totals.urgent === 3 && p.totals.mass === 75;
      return {
        pass,
        actual: `М1: ${ids(m1)} — ${n(m1.usedMass)} кг, ${n(m1.usedTime)} мин; М2: ${ids(m2)} — ${n(m2.usedMass)} кг, ${n(m2.usedTime)} мин. Итог ${p.totals.urgent} срочные, ${n(p.totals.mass)} кг.`,
      };
    },
  });

  const broken = setTruckLimit(markCompleted(two, 'A', 'M1', AT), 'M2', 'timeLimit', 25);
  runs.push({
    key: 'p13-2',
    source: 'стр. 13 · поломка после старта',
    title: 'A выполнена М1, лимит М2 снижен с 35 до 25 минут',
    expected: 'Остаток плана М2 — C и D, 35 кг за 25 минут. Вся смена: две срочные точки и 65 кг. Выполненный заезд сохранён в истории.',
    preset: 'control-two-trucks',
    state: broken,
    run() {
      const p = planShift(parseShift(broken));
      const [m1, m2] = p.trucks;
      const pass =
        m1.completed.map((c) => c.id).join() === 'A' &&
        ids(m2) === 'C+D' &&
        m2.plannedMass === 35 &&
        m2.plannedTime === 25 &&
        p.totals.urgent === 2 &&
        p.totals.mass === 65;
      return {
        pass,
        actual: `М1: A✓ (${n(m1.completedMass)} кг, свободно ${n(m1.remainingMass)} кг); М2: ${ids(m2)} — ${n(m2.plannedMass)} кг за ${n(m2.plannedTime)} мин. Итог ${p.totals.urgent} срочные, ${n(p.totals.mass)} кг.`,
      };
    },
  });

  runs.push({
    key: 'p13-3',
    source: 'стр. 13 · как проверить',
    title: 'Свой пример: последовательное распределение проигрывает',
    expected: 'Если сначала планировать М2, она забирает X — единственную точку, доступную М1, и срочная Z остаётся без машины.',
    preset: 'sequential-trap',
    state: trap,
    run() {
      const shift = parseShift(trap);
      const seq = planShift(shift, { algorithm: 'B' });
      const joint = planShift(shift, { algorithm: 'C' });
      const pass = joint.totals.urgent === seq.totals.urgent + 1;
      return {
        pass,
        actual: `Раздельно: М1 ${ids(seq.trucks[0])}, М2 ${ids(seq.trucks[1])} → ${seq.totals.urgent} срочные, ${n(seq.totals.mass)} кг. Совместно: М1 ${ids(joint.trucks[0])}, М2 ${ids(joint.trucks[1])} → ${joint.totals.urgent} срочные, ${n(joint.totals.mass)} кг. Разница: +${joint.totals.urgent - seq.totals.urgent} срочная, +${n(joint.totals.mass - seq.totals.mass)} кг.`,
      };
    },
  });

  const kp = presets['counterexample-kp'];
  if (kp) {
    runs.push({
      key: 'p14-kp',
      source: 'стр. 13–14 · свой контрпример',
      title: 'K–P: М1 25 кг / 10 мин, М2 40 кг / 25 мин, все точки 90 %',
      expected: 'Режим B отдаёт K+L второй машине, первой ничего не подходит: две срочные, 40 кг. Совместный план — М1: K, М2: L+M: три срочные, 52 кг, 21 мин.',
      preset: 'counterexample-kp',
      state: kp,
      run() {
        const shift = parseShift(kp);
        const seq = planShift(shift, { algorithm: 'B' });
        const joint = planShift(shift, { algorithm: 'C' });
        const pass =
          ids(seq.trucks[0]) === '—' &&
          ids(seq.trucks[1]) === 'K+L' &&
          seq.totals.urgent === 2 &&
          seq.totals.mass === 40 &&
          ids(joint.trucks[0]) === 'K' &&
          ids(joint.trucks[1]) === 'L+M' &&
          joint.totals.urgent === 3 &&
          joint.totals.mass === 52 &&
          joint.totals.time === 21;
        return {
          pass,
          actual: `Раздельно: М1 ${ids(seq.trucks[0])}, М2 ${ids(seq.trucks[1])} → ${seq.totals.urgent} срочные, ${n(seq.totals.mass)} кг. Совместно: М1 ${ids(joint.trucks[0])}, М2 ${ids(joint.trucks[1])} → ${joint.totals.urgent} срочные, ${n(joint.totals.mass)} кг, ${n(joint.totals.time)} мин.`,
        };
      },
    });
  }

  return runs;
}
