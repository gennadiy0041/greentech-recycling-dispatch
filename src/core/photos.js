// Фото бака при вывозе. Водитель снимает бак у точки и одним касанием отмечает, насколько он полон.
// Отметка хранится в записи выполненного заезда, а журнал фото по площадкам переживает смену:
// по нему диспетчер видит, как обычно заполнена площадка к приезду машины, и подставляет
// это заполнение в следующую смену. Модуль чистый — без DOM и хранилища, его проверяют тесты.

/** Четыре состояния, как в концепции: точный процент по фото не обещаем. */
export const PHOTO_LEVELS = [
  { key: 'empty', label: 'Пусто', fill: 5 },
  { key: 'half', label: 'Наполовину', fill: 50 },
  { key: 'full', label: 'Полный', fill: 90 },
  { key: 'over', label: 'Переполнен', fill: 100 },
];

export const photoLevel = (key) => PHOTO_LEVELS.find((l) => l.key === key) ?? null;

/** Ближайшее состояние к проценту; при равном расстоянии — более полное, чтобы не пропустить срочный бак. */
export function nearestLevel(fill) {
  let best = PHOTO_LEVELS[0];
  for (const l of PHOTO_LEVELS) if (Math.abs(l.fill - fill) <= Math.abs(best.fill - fill)) best = l;
  return best;
}

/** Метаданные фото в записи заезда: { id, level, at }. Чистая копия или null, если запись негодная. */
export function normalizePhoto(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
  if (!id || !photoLevel(raw.level)) return null;
  return { id, level: raw.level, at: typeof raw.at === 'string' ? raw.at : null };
}

/** Ключ площадки в журнале: одна и та же точка в разных сменах узнаётся по коду и названию. */
export const photoPointKey = (point) => `${String(point?.id ?? '').trim()}|${String(point?.name ?? '').trim()}`;

/**
 * Сводка по фото одной площадки: сколько вывозов сфотографировано и какое заполнение обычно
 * видно к приезду машины. Оценка — медиана процентов последних `recent` фото.
 * Возвращает null, если фото нет.
 */
export function summarizePhotos(entries, recent = 5) {
  const valid = (entries ?? [])
    .filter((e) => photoLevel(e?.level))
    .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
  if (!valid.length) return null;
  const last = valid.slice(-recent);
  const fills = last.map((e) => photoLevel(e.level).fill).sort((a, b) => a - b);
  const mid = fills.length >> 1;
  const fill = Math.round(fills.length % 2 ? fills[mid] : (fills[mid - 1] + fills[mid]) / 2);
  const newest = last[last.length - 1];
  return {
    count: valid.length,
    used: last.length,
    fill,
    level: nearestLevel(fill).key,
    lastLevel: newest.level,
    lastAt: newest.at ?? null,
  };
}
