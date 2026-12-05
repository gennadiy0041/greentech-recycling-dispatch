// Где стоят площадки на настоящей карте. В данных кейса координат нет (время заезда задано
// в сводке), поэтому площадки ставятся на реальные места кампуса: координаты зданий взяты
// из выгрузки OpenStreetMap команды (greentech-dispatch/data/map/campus_map.json, метры от центра,
// x — на восток, y — на север). Время рейса по-прежнему берётся из редактируемых данных смены.

const KX = (lat) => Math.cos((lat * Math.PI) / 180) * 111320;
const KY = 110574;

export const CAMPUSES = {
  aitu: {
    key: 'aitu',
    title: 'Astana IT University',
    short: 'Кампус AITU',
    city: 'Астана',
    address: 'пр. Мангилик Ел, 55/11 · ЖК EXPO Residence',
    center: [51.09086, 71.41841],
    base: { x: -436, y: 351, name: 'База вывоза', note: 'условная точка выезда, парковка' },
    // Учебные здания и столовая — павильоны EXPO; жильё студентов — ЖК EXPO Residence.
    main: [
      { x: -104, y: 22, place: 'павильон C1, западный вход' },
      { x: -38, y: -112, place: 'павильон C1, южный двор' },
      { x: 51, y: -196, place: 'павильон C2' },
      { x: 202, y: 51, place: 'Центр исследования энергии' },
      { x: -154, y: -177, place: 'Alem.ai' },
      { x: 205, y: 190, place: 'EXPO, северная сторона' },
      { x: -312, y: -322, place: 'павильон C4' },
      { x: 228, y: -108, place: 'ул. Хейдара Алиева' },
    ],
    dorm: [
      { x: -743, y: 75, place: 'EXPO Residence, 60/16' },
      { x: -901, y: 118, place: 'EXPO Residence, 60А/6' },
      { x: -852, y: 330, place: 'EXPO Residence, 60А/9' },
      { x: -942, y: -22, place: 'EXPO Residence, 60/3' },
      { x: -688, y: 303, place: 'EXPO Residence, 60А/17' },
    ],
  },
};

export const DEFAULT_CAMPUS = 'aitu';

const isDorm = (name) => /общеж|residence|резиденц|жил/i.test(String(name ?? ''));

/** Метры от центра кампуса → [lat, lng]. */
export function toLatLng(campus, x, y) {
  const [lat0, lng0] = campus.center;
  return [lat0 + y / KY, lng0 + x / KX(lat0)];
}

/**
 * Места площадок смены: точка → { x, y, place, lat, lng }. Площадки с «общежитием» в названии
 * встают к домам EXPO Residence, остальные — к учебным павильонам; лишние — по кольцу вокруг базы.
 * Порядок стабилен: одна и та же смена всегда рисуется одинаково.
 */
export function placeSites(points, campusKey = DEFAULT_CAMPUS) {
  const campus = CAMPUSES[campusKey] ?? CAMPUSES[DEFAULT_CAMPUS];
  const main = [...campus.main];
  const dorm = [...campus.dorm];
  const out = new Map();
  let extra = 0;
  for (const p of points ?? []) {
    let slot = isDorm(p.name) ? dorm.shift() ?? main.shift() : main.shift() ?? dorm.shift();
    if (!slot) {
      const a = (extra * 2.399) % (Math.PI * 2);
      const r = 260 + 70 * extra;
      slot = { x: campus.base.x + Math.cos(a) * r, y: campus.base.y + Math.sin(a) * r, place: 'дополнительная площадка' };
      extra += 1;
    }
    const [lat, lng] = toLatLng(campus, slot.x, slot.y);
    out.set(p.id, { ...slot, lat, lng });
  }
  const [blat, blng] = toLatLng(campus, campus.base.x, campus.base.y);
  return { campus, base: { ...campus.base, lat: blat, lng: blng }, sites: out };
}
