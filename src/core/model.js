// Ввод смены: разбор чисел, проверка полей и нормализация.
// Каждая ошибка привязана к конкретному полю (path), чтобы интерфейс подсветил,
// что именно исправить, а последний корректный план остался на экране.

import { hasAtMostTwoDecimals } from './units.js';
import { normalizePhoto } from './photos.js';

export const URGENT_THRESHOLD = 85; // срочная точка: заполнение от 85 % включительно
export const MAX_TRUCKS = 2;
export const MAX_POINTS = 16; // точный расчёт двух рейсов остаётся мгновенным (см. tests/solver-vs-bruteforce)

export const isUrgent = (fill) => fill >= URGENT_THRESHOLD;

/** Принимает «12,5», «12.5», 12.5. Пустое или нечисловое значение → NaN. */
export function parseNumber(value) {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined) return NaN;
  const s = String(value).trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

const text = (value) => (value === null || value === undefined ? '' : String(value).trim());

export function validateShift(input) {
  const errors = [];
  const fail = (path, message) => errors.push({ path, message });

  // positiveMessage — для полей, где допустимо только > 0 (масса и время заезда);
  // без него поле может быть 0 и больше (лимиты машины).
  const checkNumber = (raw, path, { label, positiveMessage }) => {
    const value = parseNumber(raw);
    if (Number.isNaN(value) || !Number.isFinite(value)) {
      fail(path, `${label}: введите число`);
    } else if (positiveMessage && value <= 0) {
      fail(path, positiveMessage);
    } else if (!positiveMessage && value < 0) {
      fail(path, `${label} не может быть отрицательным`);
    } else if (!hasAtMostTwoDecimals(value)) {
      fail(path, `${label}: не больше двух знаков после запятой`);
    }
    return value;
  };

  // --- Парк ---
  const trucksIn = Array.isArray(input?.trucks) ? input.trucks : [];
  if (trucksIn.length < 1 || trucksIn.length > MAX_TRUCKS) {
    fail('trucks', 'В парке должна быть одна или две машины');
  }
  const trucks = trucksIn.slice(0, MAX_TRUCKS).map((t, i) => ({
    id: text(t?.id) || `M${i + 1}`,
    name: text(t?.name) || `Машина ${i + 1}`,
    massLimit: checkNumber(t?.massLimit, `trucks.${i}.massLimit`, { label: 'Лимит массы' }),
    timeLimit: checkNumber(t?.timeLimit, `trucks.${i}.timeLimit`, { label: 'Лимит времени' }),
  }));
  const truckIds = new Set();
  trucks.forEach((t, i) => {
    if (truckIds.has(t.id)) fail(`trucks.${i}.id`, `ID машины «${t.id}» повторяется`);
    truckIds.add(t.id);
  });

  // --- Точки ---
  const pointsIn = Array.isArray(input?.points) ? input.points : [];
  if (pointsIn.length > MAX_POINTS) {
    fail('points', `Не больше ${MAX_POINTS} точек в одной смене`);
  }
  const seen = new Map(); // id в нижнем регистре → номер строки
  const points = pointsIn.map((p, i) => {
    const id = text(p?.id);
    if (!id) {
      fail(`points.${i}.id`, 'Укажите ID точки');
    } else if (seen.has(id.toLowerCase())) {
      fail(`points.${i}.id`, `ID «${id}» повторяется: уже есть в строке ${seen.get(id.toLowerCase()) + 1}`);
    } else {
      seen.set(id.toLowerCase(), i);
    }
    const fill = parseNumber(p?.fill);
    if (Number.isNaN(fill) || !Number.isFinite(fill)) {
      fail(`points.${i}.fill`, 'Заполнение: введите число от 0 до 100 %');
    } else if (fill < 0 || fill > 100) {
      fail(`points.${i}.fill`, 'Заполнение должно быть от 0 до 100 %');
    } else if (!hasAtMostTwoDecimals(fill)) {
      fail(`points.${i}.fill`, 'Заполнение: не больше двух знаков после запятой');
    }
    return {
      id,
      name: text(p?.name),
      material: text(p?.material),
      fill,
      mass: checkNumber(p?.mass, `points.${i}.mass`, {
        label: 'Масса партии',
        positiveMessage: 'Масса партии должна быть больше 0 кг',
      }),
      time: checkNumber(p?.time, `points.${i}.time`, {
        label: 'Время заезда',
        positiveMessage: 'Время заезда должно быть больше 0 мин',
      }),
    };
  });

  // --- Выполненные заезды (история смены) ---
  const pointById = new Map(points.map((p) => [p.id, p]));
  const completedIn = Array.isArray(input?.completed) ? input.completed : [];
  const done = new Set();
  const completed = [];
  completedIn.forEach((c, i) => {
    const pointId = text(c?.pointId);
    const truckId = text(c?.truckId);
    const point = pointById.get(pointId);
    if (!point) {
      fail(`completed.${i}`, `Выполненный заезд ссылается на несуществующую точку «${pointId}»`);
      return;
    }
    if (!truckIds.has(truckId)) {
      fail(`completed.${i}`, `Заезд ${pointId} отмечен за машиной «${truckId}», которой нет в парке`);
      return;
    }
    if (done.has(pointId)) {
      fail(`completed.${i}`, `Точка ${pointId} уже отмечена выполненной`);
      return;
    }
    done.add(pointId);
    // Фактически вывезенные груз и время фиксируются в момент отметки. Если водитель
    // поправил факт, он может отличаться от данных точки — проверяем его отдельно.
    const fact = (raw, fallback, field, label, unit) => {
      if (raw === undefined || raw === null || raw === '') return fallback;
      const value = parseNumber(raw);
      if (Number.isNaN(value) || !Number.isFinite(value)) {
        fail(`completed.${i}.${field}`, `Заезд ${pointId}: факт «${label}» — введите число`);
      } else if (value <= 0) {
        fail(`completed.${i}.${field}`, `Заезд ${pointId}: факт «${label}» должен быть больше 0 ${unit}`);
      } else if (!hasAtMostTwoDecimals(value)) {
        fail(`completed.${i}.${field}`, `Заезд ${pointId}: факт «${label}» — не больше двух знаков после запятой`);
      }
      return value;
    };
    completed.push({
      pointId,
      truckId,
      name: c?.name ?? point.name,
      material: c?.material ?? point.material,
      fill: c?.fill !== undefined ? parseNumber(c.fill) : point.fill,
      mass: fact(c?.mass, point.mass, 'mass', 'масса', 'кг'),
      time: fact(c?.time, point.time, 'time', 'время', 'мин'),
      planMass: c?.planMass !== undefined ? parseNumber(c.planMass) : point.mass,
      planTime: c?.planTime !== undefined ? parseNumber(c.planTime) : point.time,
      at: c?.at ?? null,
    });
    // Фото бака при вывозе (необязательно): только ссылка на снимок и отметка заполнения.
    const photo = normalizePhoto(c?.photo);
    if (photo) completed.at(-1).photo = photo;
  });

  return {
    ok: errors.length === 0,
    errors,
    shift: { name: text(input?.name) || 'Смена', trucks, points, completed },
  };
}

/** Удобная обёртка для скриптов и тестов: бросает исключение с перечнем ошибок. */
export function parseShift(input) {
  const result = validateShift(input);
  if (!result.ok) {
    const details = result.errors.map((e) => `${e.path}: ${e.message}`).join('; ');
    throw new Error(`Некорректная смена: ${details}`);
  }
  return result.shift;
}
