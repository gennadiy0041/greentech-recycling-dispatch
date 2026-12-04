// Правила сравнения планов — единые для интерфейса, тестов и эксперимента.
//
// Один рейс и парк сравниваются лексикографически:
//   1) больше срочных точек (заполнение ≥ 85 %);
//   2) больше вывезенная масса;
//   3) меньше суммарное время заездов;
//   4) при полном совпадении — список ID, первый по алфавиту.
// Для двух машин п. 4 задание оставляет на усмотрение («допустим любой оптимальный план»).
// Чтобы результат был воспроизводимым, берём общий список ID по алфавиту, а при одном и том же
// наборе — распределение, где первая (по ID) различающаяся точка отдана машине с меньшим номером.

export function compareIds(a, b) {
  // Посимвольное сравнение: не зависит от локали браузера и одинаково в Node.
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareIdLists(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const c = compareIds(a[i], b[i]);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

export function sortIds(ids) {
  return [...ids].sort(compareIds);
}

/**
 * outcome = { urgent, mass, time, lists: string[][] } — массы и время в целых единицах.
 * Возвращает < 0, если a лучше b; > 0, если b лучше a; 0 — полностью одинаковы.
 */
export function compareOutcomes(a, b) {
  if (a.urgent !== b.urgent) return b.urgent - a.urgent;
  if (a.mass !== b.mass) return b.mass - a.mass;
  if (a.time !== b.time) return a.time - b.time;
  const unionA = sortIds(a.lists.flat());
  const unionB = sortIds(b.lists.flat());
  const byUnion = compareIdLists(unionA, unionB);
  if (byUnion !== 0) return byUnion;
  const truckOf = (o) => {
    const m = new Map();
    o.lists.forEach((ids, t) => ids.forEach((id) => m.set(id, t)));
    return m;
  };
  const ta = truckOf(a);
  const tb = truckOf(b);
  for (const id of unionA) {
    if (ta.get(id) !== tb.get(id)) return ta.get(id) - tb.get(id);
  }
  return 0;
}

/** Причина, по которой план a проигрывает плану b (для объяснений). */
export function lostOn(a, b) {
  if (a.urgent !== b.urgent) return 'urgent';
  if (a.mass !== b.mass) return 'mass';
  if (a.time !== b.time) return 'time';
  return 'tie';
}
