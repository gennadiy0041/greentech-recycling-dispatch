// Режим «Зал»: зрители сканируют QR-код на экране и становятся водителями площадок
// живой смены. С телефона (zal/index.html) приходит заполнение бака → диспетчерская
// меняет показание и пересчитывает весь план → телефон получает ответ: забирает ли
// его бак машина, а если нет — какого лимита не хватило.
//
// Связь — публичный сервис ntfy.sh (бесплатно, без аккаунта и ключей): телефоны пишут в
// тему смены, экран публикует состояние в тему «-s». Код темы случайный. Режим выключен
// по умолчанию и не участвует в основном сценарии: без сети он просто не подключается.

const NTFY = 'https://ntfy.sh/';
const PUBLIC_ROOT = 'https://gennadiy0041.github.io/greentech-recycling-dispatch/';
const PRESET = 'zal-campus';
const KEY = 'obhod/zal';

const app = () => window.__obhod;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const z = {
  on: false,
  topic: null,
  es: null,
  linked: false,
  signals: 0,
  phones: new Set(),
  feed: [],
  seq: 0,
  big: false,
  folded: false,
  publishTimer: null,
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved?.topic) z.topic = saved.topic;
  } catch {
    /* хранилище недоступно */
  }
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ topic: z.topic }));
  } catch {
    /* хранилище недоступно */
  }
}
const newTopic = () => `obhod-zal-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;

/** Адрес страницы телефона: на GitHub Pages — рядом с «ОБХОДом», локально — опубликованная копия. */
function phoneUrl({ local = false } = {}) {
  const base = local || location.hostname.endsWith('github.io') ? new URL('../zal/', location.href).href : `${PUBLIC_ROOT}zal/`;
  return `${base}?t=${z.topic}`;
}
const qrSrc = (size) => `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&ecc=M&data=${encodeURIComponent(phoneUrl())}`;

/* ------------------------------------------------------------ включение */

function enable() {
  const a = app();
  if (!a?.state?.presets?.length) return;
  if (!z.topic) z.topic = newTopic();
  save();
  z.on = true;
  z.folded = false;
  z.signals = 0;
  z.phones = new Set();
  z.feed = [];
  // Каждый запуск режима — чистая живая смена: все площадки ниже 85 %, срочных нет.
  a.loadPreset(PRESET, { reason: 'Режим «Зал»: живая смена' });
  a.go?.('shift');
  connect();
  renderPanel();
  publishSoon(0);
}

function disable() {
  z.on = false;
  z.big = false;
  z.es?.close();
  z.es = null;
  z.linked = false;
  renderPanel();
}

function connect() {
  z.es?.close();
  z.linked = false;
  const es = new EventSource(`${NTFY}${z.topic}/sse`);
  z.es = es;
  es.onopen = () => {
    z.linked = true;
    renderPanel();
  };
  es.onerror = () => {
    z.linked = false;
    renderPanel();
  };
  es.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.event !== 'message') return;
      onSignal(JSON.parse(msg.message));
    } catch {
      /* чужое сообщение в теме — пропускаем */
    }
  };
}

/* ------------------------------------------------------------ сигнал из зала */

function onSignal(sig) {
  const a = app();
  const s = a?.state;
  if (!z.on || !s?.draft || sig?.v !== 1) return;
  const index = s.draft.points.findIndex((p) => p.id === String(sig.p));
  const fill = Math.round(Number(sig.f));
  if (index < 0 || !Number.isFinite(fill) || fill < 0 || fill > 100) return;
  const point = s.draft.points[index];
  z.signals += 1;
  if (sig.c) z.phones.add(String(sig.c));
  const done = (s.committed?.completed ?? []).some((c) => c.pointId === point.id);
  if (done) {
    pushFeed(point, fill, 'вывоз уже подтверждён');
    publishSoon();
    renderPanel();
    return;
  }
  const before = Number(point.fill);
  point.fill = fill;
  const urgentNow = fill >= 85;
  const ok = a.recalc(`Сигнал из зала: ${point.id} · ${point.name} — ${before} → ${fill} %`);
  if (!ok) return;
  pushFeed(point, fill, urgentNow && before < 85 ? 'стала срочной' : '');
  a.toast?.(`Из зала: ${point.id} · ${point.name} — ${fill} %${urgentNow ? ' · срочно' : ''}. План пересчитан.`);
  setTimeout(() => ping(point.id), 60);
  renderPanel();
}

function pushFeed(point, fill, note) {
  z.feed.unshift({ id: point.id, name: point.name, fill, note, at: new Date() });
  z.feed = z.feed.slice(0, 3);
}

/** Кольцо-вспышка на маркере площадки, от которой пришёл сигнал. */
function ping(id) {
  document.querySelectorAll('.mk').forEach((mk) => {
    if (mk.querySelector('.mk-label b')?.textContent !== id) return;
    mk.classList.remove('zal-ping');
    void mk.offsetWidth;
    mk.classList.add('zal-ping');
  });
}

/* ------------------------------------------------------------ ответ телефонам */

function publishSoon(delay = 500) {
  if (!z.on) return;
  clearTimeout(z.publishTimer);
  z.publishTimer = setTimeout(publish, delay);
}

const dative = (name) => String(name).replace(/^Машина/, 'Машине');

function snapshot() {
  const s = app().state;
  const plan = s.plan;
  const shift = s.committed;
  if (!plan || !shift) return null;
  const status = new Map();
  plan.trucks.forEach((t) => {
    t.completed.forEach((c) => status.set(c.id, { s: 'done', tr: t.name }));
    t.planned.forEach((p, k) => status.set(p.id, { s: 'plan', tr: t.name, k: t.completed.length + k + 1 }));
  });
  for (const d of plan.deferred) {
    if (!d.urgent) {
      status.set(d.id, { s: 'wait' });
      continue;
    }
    const fix = d.fix;
    const truck = fix ? plan.trucks[fix.index] : null;
    const parts = fix ? [fix.massShort > 0 ? `${fix.massShort} кг` : '', fix.timeShort > 0 ? `${fix.timeShort} мин` : ''].filter(Boolean) : [];
    status.set(d.id, { s: 'risk', why: truck && parts.length ? `${dative(truck.name)} не хватает ${parts.join(' и ')}` : '' });
  }
  return {
    v: 1,
    seq: ++z.seq,
    name: shift.name,
    pts: shift.points.map((p) => ({ id: p.id, nm: p.name, mat: p.material, f: p.fill, place: s.geo?.sites?.get(p.id)?.place, ...(status.get(p.id) ?? { s: 'wait' }) })),
    tot: { u: plan.totals.urgent, m: plan.totals.mass },
    sig: z.signals,
    ph: z.phones.size,
  };
}

async function publish() {
  const snap = z.on && snapshot();
  if (!snap) return;
  try {
    await fetch(`${NTFY}${z.topic}-s`, { method: 'POST', body: JSON.stringify(snap) });
  } catch {
    /* нет сети: телефоны получат состояние после следующего пересчёта */
  }
}

/* ------------------------------------------------------------ панель на экране */

let $panel = null;

function renderPanel() {
  if (!$panel) {
    $panel = document.createElement('div');
    $panel.id = 'zal-panel';
    document.body.appendChild($panel);
    $panel.addEventListener('click', onPanelClick);
  }
  document.querySelectorAll('[data-zal="toggle"]').forEach((b) => b.classList.toggle('is-on', z.on));
  if (!z.on) {
    $panel.innerHTML = '';
    $panel.className = '';
    return;
  }
  const s = app().state;
  const t = s.plan?.totals;
  const link = `<span class="zal-link${z.linked ? ' on' : ''}"><i></i>${z.linked ? 'на связи' : 'подключаемся…'}</span>`;
  const stats = `<div class="zal-stats">
      <div><b>${z.signals}</b><span>сигналов</span></div>
      <div><b>${z.phones.size}</b><span>телефонов</span></div>
      <div><b>${t?.urgent ?? 0}</b><span>срочных в плане</span></div>
    </div>`;
  if (z.folded) {
    $panel.className = 'zal folded';
    $panel.innerHTML = `<button class="zal-pill" data-zal="unfold">${link}<b>Зал</b> · ${z.signals} сигн. · ${z.phones.size} тел.</button>`;
    return;
  }
  const feed = z.feed.length
    ? `<ul class="zal-feed">${z.feed
        .map((f) => `<li><b>${esc(f.id)}</b> ${esc(f.name)} <span class="${f.fill >= 85 ? 'hot' : ''}">${f.fill} %</span>${f.note ? ` <em>${esc(f.note)}</em>` : ''}</li>`)
        .join('')}</ul>`
    : '<p class="zal-hint">Ждём первый сигнал: каждому телефону выпадает своя площадка.</p>';
  $panel.className = `zal${z.big ? ' big' : ''}`;
  $panel.innerHTML = `
    <div class="zal-card">
      <div class="zal-head"><b>Зал = город</b>${link}</div>
      <img class="zal-qr" src="${esc(qrSrc(z.big ? 900 : 420))}" alt="QR-код: открыть площадку на телефоне" />
      <p class="zal-call">Наведите камеру — станьте водителем площадки и отметьте, насколько полон бак.</p>
      ${stats}
      ${feed}
      <div class="zal-actions">
        <button data-zal="big">${z.big ? 'Обычный размер' : 'QR крупно'}</button>
        <button data-zal="fold">Свернуть</button>
        <button data-zal="off">Выключить</button>
      </div>
      <div class="zal-foot">
        <a href="${esc(phoneUrl({ local: true }))}" target="_blank" rel="noopener">телефон на этом компьютере</a>
        <button data-zal="restart" title="Новый код смены: старые телефоны отключатся, план вернётся к исходным данным">новый код</button>
      </div>
    </div>`;
}

function onPanelClick(e) {
  const b = e.target.closest('[data-zal]');
  if (!b) return;
  const act = b.dataset.zal;
  if (act === 'big') z.big = !z.big;
  else if (act === 'fold') {
    z.folded = true;
    z.big = false;
  } else if (act === 'unfold') z.folded = false;
  else if (act === 'off') return disable();
  else if (act === 'restart') {
    z.topic = newTopic();
    save();
    z.seq = 0;
    return enable();
  }
  renderPanel();
}

/* ------------------------------------------------------------ старт */

load();
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-zal="toggle"]');
  if (!b) return;
  e.preventDefault();
  if (z.on) {
    z.folded = !z.folded;
    renderPanel();
  } else enable();
});
// Любой пересчёт (сигнал из зала, лимит от жюри, выполненный заезд) — новое состояние телефонам.
document.addEventListener('obhod:recalc', () => {
  if (!z.on) return;
  publishSoon();
  renderPanel();
});
// Шапка перерисовывается вместе с экраном: подсветка кнопки «Зал» после каждого рендера.
new MutationObserver(() => document.querySelectorAll('[data-zal="toggle"]').forEach((b) => b.classList.toggle('is-on', z.on))).observe(document.getElementById('app'), { childList: true });
if (new URLSearchParams(location.search).has('zal')) {
  const wait = setInterval(() => {
    if (app()?.state?.presets?.length) {
      clearInterval(wait);
      enable();
    }
  }, 200);
}

window.__zal = { enable, disable, state: z };
