// Цвета и шрифты — те же, что в интерфейсе диспетчерской (web/styles.css, :root).
export const C = {
  bg: '#ebe9e2',
  surface: '#f7f6f2',
  card: '#fdfcfa',
  ink: '#131513',
  ink2: '#3b3f3a',
  ink3: '#74786f',
  ink4: '#a3a69c',
  line: '#dad6cb',
  urgent: '#ff4d12',
  urgentInk: '#c73500',
  ok: '#10744a',
  m1: '#2f53e0',
  m2: '#0b7d6c',
  paper: '#f2f1ec',
} as const;

export const F = {
  display: "'Bahnschrift SemiCondensed', Bahnschrift, 'DIN Alternate', 'DIN Next', 'Roboto Condensed', sans-serif",
  text: "'Segoe UI Variable Text', 'Segoe UI', system-ui, 'Helvetica Neue', Arial, sans-serif",
  mono: "'Cascadia Mono', 'Cascadia Code', Consolas, 'SF Mono', ui-monospace, monospace",
} as const;
