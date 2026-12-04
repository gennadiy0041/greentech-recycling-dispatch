// Мелкие помощники интерфейса: экранирование, иконки, форматирование чисел.

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 12.5 → «12,5»; целые без дробной части. */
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

export const urgentWord = (n) => plural(n, 'срочная', 'срочные', 'срочных');
export const pointWord = (n) => plural(n, 'точка', 'точки', 'точек');

export const time = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

const paths = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5"/><path d="M12 17.2v.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4 15v5h16v-5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4 15v5h16v-5"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 107.5-7.5A7.4 7.4 0 006.6 6.8"/><path d="M4.5 3.5v4.5H9"/>',
  play: '<path d="M8 5.5l10.5 6.5L8 18.5z"/>',
  truck: '<path d="M3 6.5h11v10H3z"/><path d="M14 9.5h4l3 3v4h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.6v.4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  bars: '<path d="M5 20V11M10.5 20V5M16 20v-6M3 20h18"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="M3.5 6.5l1.2 1.2L7 5.4M3.5 12l1.2 1.2L7 10.9M3.5 17.5l1.2 1.2L7 16.4"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  camera: '<path d="M3.5 8.5h3.7l1.7-2.6h6.2l1.7 2.6h3.7v10.6h-17z"/><circle cx="12" cy="13.6" r="3.4"/>',
};

export const icon = (name, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${paths[name] ?? ''}</svg>`;

/** Контейнер с уровнем заполнения и отметкой порога 85 %. */
export const binGlyph = (fill, urgent) => {
  const f = Number.isFinite(fill) ? Math.max(0, Math.min(100, fill)) : 0;
  const inner = 13;
  const h = (inner * f) / 100;
  const y = 17.5 - h;
  const thr = 17.5 - inner * 0.85;
  const color = urgent ? 'var(--urgent)' : 'var(--ink-4)';
  return `<svg class="bin" viewBox="0 0 13 20" aria-hidden="true">
    <path d="M0.6 2.2h11.8" stroke="var(--ink-2)" stroke-width="1.3" stroke-linecap="round"/>
    <rect x="1.4" y="3.6" width="10.2" height="15.4" rx="1.4" fill="#fff" stroke="var(--ink-2)" stroke-width="1.2"/>
    <rect x="2.6" y="${y.toFixed(2)}" width="7.8" height="${h.toFixed(2)}" rx="0.6" fill="${color}"/>
    <path d="M2.2 ${thr.toFixed(2)}h8.6" stroke="var(--urgent)" stroke-width="0.8" stroke-dasharray="1.2 1"/>
  </svg>`;
};

export const MATERIALS = [
  { key: 'Бумага', color: 'var(--paper)' },
  { key: 'Пластик', color: 'var(--plastic)' },
  { key: 'Стекло', color: 'var(--glass)' },
  { key: 'Металл', color: 'var(--metal)' },
  { key: 'Органика', color: 'var(--organic)' },
  { key: 'Другое', color: 'var(--other)' },
];

export const materialColor = (name) => MATERIALS.find((m) => m.key === name)?.color ?? 'var(--other)';

export const truckVar = (index) => `var(--m${index + 1})`;
export const truckLabel = (index) => `М${index + 1}`;
