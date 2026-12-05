// Мелкие помощники интерфейса «ОБХОД»: экранирование, числа, склонения, время, иконки.

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 12.5 → «12,5»; целые без дробной части; минус — типографский. */
export const num = (value) => {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const r = Math.round(value * 100) / 100;
  return String(r).replace('-', '−').replace('.', ',');
};

export const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};

export const siteWord = (n) => plural(n, 'площадка', 'площадки', 'площадок');
export const urgentWord = (n) => plural(n, 'срочная', 'срочные', 'срочных');

/** ISO → «04:12». */
export const clock = (iso) => {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
};

/** Минуты от начала смены → «09:35». */
export const SHIFT_START = 9 * 60;
export const hhmm = (minutesFromStart) => {
  const m = Math.round(SHIFT_START + minutesFromStart);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export const truckLabel = (index) => `М${index + 1}`;
export const truckName = (index) => `Машина ${index + 1}`;

export const MATERIALS = ['Бумага', 'Пластик', 'Стекло', 'Металл', 'Органика', 'Другое'];
const MAT_COLORS = { Бумага: '#3c7be0', Пластик: '#e6a817', Стекло: '#1f9d78', Металл: '#7a8691', Органика: '#8a6a3d', Другое: '#a59f8f' };
export const materialColor = (name) => MAT_COLORS[name] ?? MAT_COLORS.Другое;

const paths = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5"/><path d="M12 17.2v.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4 15v5h16v-5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4 15v5h16v-5"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 107.5-7.5A7.4 7.4 0 006.6 6.8"/><path d="M4.5 3.5v4.5H9"/>',
  play: '<path d="M8 5.5l10.5 6.5L8 18.5z"/>',
  truck: '<path d="M2.5 6.5h11.5v10H2.5z"/><path d="M14 9.5h4.2l3.3 3.4v3.6H14"/><circle cx="6.5" cy="17.4" r="1.9"/><circle cx="17.5" cy="17.4" r="1.9"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.6v.4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M7.5 13.5h1M11.5 13.5h1M15.5 13.5h1M7.5 17h1M11.5 17h1"/>',
  report: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5V8h5"/><path d="M9.5 17v-3M12.5 17v-5.5M15.5 17v-2"/>',
  pin: '<path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0113 0C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>',
  camera: '<path d="M3.5 8.5h3.7l1.7-2.6h6.2l1.7 2.6h3.7v10.6h-17z"/><circle cx="12" cy="13.6" r="3.4"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  map: '<path d="M3.5 6.5l5.5-2.5 6 2.5 5.5-2.5v13.5l-5.5 2.5-6-2.5-5.5 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="M4 6.5h.5M4 12h.5M4 17.5h.5"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.6 12l2.4 2.4 4.4-4.6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  flag: '<path d="M5 21V4.5"/><path d="M5 4.5h12l-2.5 4 2.5 4H5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  base: '<path d="M3.5 10.5L12 4l8.5 6.5V20h-17z"/><path d="M9 20v-5.5h6V20"/>',
  bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  scale: '<path d="M12 4v16M6 20h12"/><path d="M5 8h14"/><path d="M5 8l-2.5 6a2.8 2.8 0 005 0zM19 8l-2.5 6a2.8 2.8 0 005 0z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
};

export const icon = (name, extra = '') => {
  const m = extra.match(/class="([^"]*)"/);
  const cls = m ? m[1] : 'ic';
  const rest = m ? extra.replace(m[0], '') : extra;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${rest}>${paths[name] ?? ''}</svg>`;
};

/** Знак «ОБХОД»: контур маршрута с точкой площадки — строгая геометрия, цвет из currentColor. */
export const logoMark = (size = 28) => `<svg class="logo-mark" width="${size}" height="${size}" viewBox="0 0 28 28" aria-hidden="true" fill="none">
  <rect x="2.5" y="2.5" width="23" height="23" rx="5" stroke="currentColor" stroke-width="2.2" opacity="0.45"/>
  <path d="M8 19.5V11a3 3 0 013-3h8.5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="19.5" cy="19" r="3" fill="currentColor"/>
</svg>`;
