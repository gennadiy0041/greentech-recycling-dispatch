// Карта смены — настоящая карта Астаны: Leaflet и спутниковая съёмка Esri World Imagery
// (или тёмная схема Esri; без ключей и оплаты), линии рейсов — по реальным улицам
// (маршрутизатор OSRM на данных OpenStreetMap).
// Модель кейса не меняется: каждый заезд — рейс «база → площадка → база», время заезда берётся
// из данных смены, а улицы нужны только чтобы показать, куда едет машина.
// Нет сети — карта сама переходит на офлайн-схему, расчёт и все экраны работают как прежде.
// 2ГИС, Яндекс и Google требуют ключ API: с ключом команды подложку можно сменить в BASES.

import { esc, icon, num } from './util.js';

const LEAFLET = {
  js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  jsSri: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
  css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  cssSri: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
};
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
export const BASES = {
  sat: {
    title: 'Спутник',
    layers: [`${ESRI}World_Imagery/MapServer/tile/{z}/{y}/{x}`, `${ESRI}Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`],
    attribution: 'Снимки © Esri, Maxar, Earthstar Geographics · маршруты OSRM, © OpenStreetMap',
  },
  dark: {
    title: 'Схема',
    layers: [`${ESRI}Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, `${ESRI}Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`],
    attribution: '© Esri, HERE, Garmin, © OpenStreetMap · маршруты OSRM',
  },
};
const BASE_KEY = 'obhod/base';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const ROUTES_KEY = 'obhod/routes-v1';
export const TRUCK_COLORS = ['#34d399', '#22d3ee'];
export const PROPOSAL_COLOR = '#f59e0b';

const readBase = () => {
  try {
    return localStorage.getItem(BASE_KEY) || 'sat';
  } catch {
    return 'sat';
  }
};

let libPromise = null;
function loadLeaflet() {
  libPromise ??= new Promise((resolve, reject) => {
    if (window.L?.map) return resolve(window.L);
    if (!navigator.onLine) return reject(new Error('offline'));
    const css = document.createElement('link');
    Object.assign(css, { rel: 'stylesheet', href: LEAFLET.css, integrity: LEAFLET.cssSri, crossOrigin: '' });
    document.head.prepend(css);
    const s = document.createElement('script');
    Object.assign(s, { src: LEAFLET.js, integrity: LEAFLET.jsSri, crossOrigin: '', async: true });
    s.onload = () => (window.L?.map ? resolve(window.L) : reject(new Error('no Leaflet')));
    s.onerror = () => reject(new Error('load error'));
    document.head.append(s);
  });
  return libPromise;
}

/* ------------------------------------------------------------ маршруты по улицам */

const routeCache = new Map(Object.entries(readRoutes()));
const pending = new Set();
const queue = [];
let busy = false;

function readRoutes() {
  try {
    return JSON.parse(localStorage.getItem(ROUTES_KEY) ?? '{}');
  } catch {
    return {};
  }
}
function saveRoutes() {
  try {
    localStorage.setItem(ROUTES_KEY, JSON.stringify(Object.fromEntries([...routeCache].slice(-60))));
  } catch {
    /* без кэша */
  }
}
const keyOf = (a, b) => `${a.lat.toFixed(5)},${a.lng.toFixed(5)}>${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;

/** Петля «база → площадка → база» по улицам; пока не загружена — прямые отрезки. */
export function loopRoute(base, site, onReady) {
  const key = keyOf(base, site);
  const hit = routeCache.get(key);
  if (hit) return hit;
  if (!pending.has(key) && navigator.onLine) {
    pending.add(key);
    queue.push({ key, base, site, onReady });
    pump();
  }
  return { coords: [[base.lat, base.lng], [site.lat, site.lng], [base.lat, base.lng]], distance: null, straight: true };
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    const { base: b, site: s } = job;
    try {
      const url = `${OSRM}${b.lng},${b.lat};${s.lng},${s.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
      const res = await fetch(url);
      const data = await res.json();
      const r = data.routes?.[0];
      if (r) {
        routeCache.set(job.key, { coords: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]), distance: r.distance });
        saveRoutes();
        job.onReady?.();
      }
    } catch {
      /* сеть пропала — остаются прямые отрезки */
    }
    pending.delete(job.key);
  }
  busy = false;
}

/* ------------------------------------------------------------ маркеры */

function pointMarker(p) {
  const cls = `mk mk-${p.status}${p.truck != null ? ` tr-${p.truck + 1}` : ''}${p.selected ? ' is-sel' : ''}${p.dim ? ' is-dim' : ''}`;
  const glyph = p.status === 'done' ? icon('check') : p.status === 'risk' || p.status === 'drop' ? '!' : esc(p.id);
  return `<div class="${cls}" style="--truck:${p.truck != null ? TRUCK_COLORS[p.truck] : 'transparent'}">
    <span class="mk-dot">${glyph}</span>
    <span class="mk-label"><b>${esc(p.id)}</b> ${esc(p.name || '')}<i>${num(p.fill)} %</i></span>
  </div>`;
}

const baseMarker = (b) => `<div class="mk mk-base"><span class="mk-dot">${icon('base')}</span><span class="mk-label"><b>${esc(b.name)}</b></span></div>`;
const truckMarker = (t, dx = 0) => `<div class="mk-truck tr-${t.index + 1}"${dx ? ` style="margin-left:${dx}px"` : ''}>${icon('truck')}<b>${esc(t.label)}</b></div>`;

/* ------------------------------------------------------------ геометрия пути */

function pathLengths(coords) {
  const acc = [0];
  for (let i = 1; i < coords.length; i += 1) {
    const [a, b] = [coords[i - 1], coords[i]];
    const dy = (b[0] - a[0]) * 111000;
    const dx = (b[1] - a[1]) * 111000 * Math.cos((a[0] * Math.PI) / 180);
    acc.push(acc[i - 1] + Math.hypot(dx, dy));
  }
  return acc;
}
function pointAt(coords, acc, t) {
  const total = acc[acc.length - 1] || 1;
  const d = t * total;
  let i = 1;
  while (i < acc.length - 1 && acc[i] < d) i += 1;
  const seg = acc[i] - acc[i - 1] || 1;
  const k = Math.min(1, Math.max(0, (d - acc[i - 1]) / seg));
  const [a, b] = [coords[i - 1], coords[i]];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/* ------------------------------------------------------------ вид карты */

export class MapView {
  constructor({ onSelect } = {}) {
    this.el = document.createElement('div');
    this.el.className = 'map-canvas';
    this.onSelect = onSelect;
    this.mode = 'loading';
    this.model = null;
    this.fitKey = null;
    this.trucks = [];
    this.anim = 0;
    this.redrawSoon = () => {
      clearTimeout(this.t);
      this.t = setTimeout(() => this.draw(), 60);
    };
  }

  mount(slot) {
    if (!slot) return;
    if (this.el.parentNode !== slot) slot.append(this.el);
    if (this.mode === 'loading' && !this.started) this.start();
    if (this.map) this.map.invalidateSize({ pan: false });
  }

  start() {
    this.started = true;
    this.el.innerHTML = '<div class="map-loading"><span></span>Загружаем карту…</div>';
    // Медленная сеть: через 6 с показываем офлайн-схему, а когда карта догрузится — меняем схему на неё.
    const fallback = setTimeout(() => {
      if (this.mode !== 'loading') return;
      this.mode = 'svg';
      this.el.classList.add('is-svg');
      this.draw();
    }, 6000);
    loadLeaflet()
      .then((L) => {
        clearTimeout(fallback);
        this.initReal(L);
      })
      .catch(() => {
        clearTimeout(fallback);
        this.mode = 'svg';
        this.el.classList.add('is-svg');
        this.draw();
      });
  }

  initReal(L) {
    this.el.innerHTML = '';
    this.el.classList.remove('is-svg');
    this.fitKey = null;
    try {
      this.L = L;
      this.map = L.map(this.el, { center: [51.0905, 71.415], zoom: 16, zoomControl: false, scrollWheelZoom: true, zoomSnap: 0.25, zoomDelta: 0.5 });
      this.map.attributionControl.setPrefix(false);
      this.setBase(this.base ?? readBase(), false);
      L.control.zoom({ position: 'bottomright' }).addTo(this.map);
      this.map.on('zoomend', () => this.declutter());
      this.lines = L.featureGroup().addTo(this.map);
      this.marks = L.featureGroup().addTo(this.map);
      this.mode = 'real';
      this.el.classList.add('is-real');
    } catch {
      this.mode = 'svg';
      this.el.classList.add('is-svg');
    }
    this.draw();
  }

  update(model) {
    this.model = model;
    if (this.map) {
      this.setInteractive(model?.interactive !== false);
      if ((model?.labels !== false) !== (this.labels !== false)) {
        this.labels = model?.labels !== false;
        this.setBase(this.base, false);
      }
    }
    this.draw();
  }

  /** На главной карта — фон: без колеса, перетаскивания и фокуса клавиатуры. */
  setInteractive(on) {
    if (this.interactive === on) return;
    this.interactive = on;
    const h = ['dragging', 'scrollWheelZoom', 'doubleClickZoom', 'boxZoom', 'keyboard', 'touchZoom'];
    h.forEach((k) => this.map[k] && (on ? this.map[k].enable() : this.map[k].disable()));
    this.el.classList.toggle('is-static', !on);
    this.el.setAttribute('tabindex', on ? '0' : '-1');
  }

  /** Подписи соседних меток не должны налезать: такую подпись переносим влево от точки. */
  declutter() {
    requestAnimationFrame(() => {
      const labels = [...this.el.querySelectorAll('.mk-label')];
      const dots = [...this.el.querySelectorAll('.mk-dot')].map((d) => d.getBoundingClientRect());
      const box = this.el.getBoundingClientRect();
      const placed = [];
      for (const lab of labels) {
        lab.classList.remove('flip');
        let r = lab.getBoundingClientRect();
        const own = lab.parentElement.querySelector('.mk-dot')?.getBoundingClientRect();
        const hits = (rect) => rect.right > box.right - 8 || dots.some((d) => d !== own && !(d.right < rect.left || d.left > rect.right || d.bottom < rect.top || d.top > rect.bottom)) || placed.some((p) => !(p.right < rect.left || p.left > rect.right || p.bottom < rect.top || p.top > rect.bottom));
        if (hits(r)) {
          lab.classList.add('flip');
          const r2 = lab.getBoundingClientRect();
          if (hits(r2) && r2.left < box.left + 8) lab.classList.remove('flip');
          else r = r2;
        }
        placed.push(lab.getBoundingClientRect());
      }
    });
  }

  /** Подложка: спутник или тёмная схема; выбор запоминается. */
  setBase(key, persist = true) {
    const base = BASES[key] ? key : 'sat';
    this.base = base;
    if (persist) {
      try {
        localStorage.setItem(BASE_KEY, base);
      } catch {}
    }
    this.el.classList.toggle('base-sat', base === 'sat');
    this.el.classList.toggle('base-dark', base === 'dark');
    if (!this.map) return;
    this.tiles?.forEach((t) => t.remove());
    const layers = this.labels === false ? BASES[base].layers.slice(0, 1) : BASES[base].layers;
    this.tiles = layers.map((url, i) =>
      this.L.tileLayer(url, { attribution: i === 0 ? BASES[base].attribution : '', maxZoom: 19, maxNativeZoom: base === 'sat' ? 19 : 16 }).addTo(this.map),
    );
    this.tiles.forEach((t) => t.bringToBack());
    this.tiles[0].bringToBack();
  }

  draw() {
    const m = this.model;
    if (!m) return;
    if (this.mode === 'svg') return this.drawSvg(m);
    if (this.mode !== 'real') return;
    const L = this.L;
    this.lines.clearLayers();
    this.marks.clearLayers();
    this.trucks = [];

    const geo = (pointId) => loopRoute(m.base, m.sites.get(pointId), this.redrawSoon);
    // Порядок слоёв: выполненные → текущий план → предложение поверх.
    const order = { done: 0, plan: 1, proposal: 2 };
    const routes = [...m.routes].sort((a, b) => order[a.kind] - order[b.kind]);
    for (const r of routes) {
      const g = geo(r.pointId);
      if (r.kind === 'done') {
        L.polyline(g.coords, { color: '#050807', weight: 6, opacity: r.dim ? 0.15 : 0.55 }).addTo(this.lines);
        L.polyline(g.coords, { color: '#e7efeb', weight: 3, opacity: r.dim ? 0.3 : 0.85, dashArray: '1 8', lineCap: 'round' }).addTo(this.lines);
      } else if (r.kind === 'proposal') {
        L.polyline(g.coords, { color: '#050807', weight: 8, opacity: 0.7 }).addTo(this.lines);
        L.polyline(g.coords, { color: PROPOSAL_COLOR, weight: 4, dashArray: '9 8', lineCap: 'butt' }).addTo(this.lines);
      } else {
        const c = TRUCK_COLORS[r.truck] ?? TRUCK_COLORS[0];
        L.polyline(g.coords, { color: '#050807', weight: 8, opacity: r.dim ? 0.25 : 0.75 }).addTo(this.lines);
        L.polyline(g.coords, { color: c, weight: 4, opacity: r.dim ? 0.3 : 1 }).addTo(this.lines);
      }
    }

    const add = (latlng, html, z, onClick) => {
      const mk = L.marker(latlng, { icon: L.divIcon({ className: 'mk-wrap', html, iconSize: [0, 0] }), zIndexOffset: z, riseOnHover: true }).addTo(this.marks);
      if (onClick) mk.on('click', onClick);
      return mk;
    };
    add([m.base.lat, m.base.lng], baseMarker(m.base), 100);
    for (const p of m.points) {
      const s = m.sites.get(p.id);
      const z = p.status === 'risk' || p.status === 'drop' ? 900 : p.status === 'add' ? 800 : p.selected ? 1000 : 300;
      add([s.lat, s.lng], pointMarker(p), z, () => this.onSelect?.(p.id));
    }
    // Машины едут по своему ближайшему рейсу: туда и обратно, как в модели кейса.
    // Машины без заездов стоят на базе рядом, а не друг на друге.
    const idle = m.trucks.filter((t) => !t.nextPointId);
    for (const t of m.trucks) {
      if (!t.nextPointId) {
        const k = idle.indexOf(t);
        add([m.base.lat, m.base.lng], truckMarker(t, (k - (idle.length - 1) / 2) * 62), 2000 + t.index);
        continue;
      }
      const g = geo(t.nextPointId);
      const acc = pathLengths(g.coords);
      const marker = add(pointAt(g.coords, acc, 0.3), truckMarker(t), 2000 + t.index);
      this.trucks.push({ marker, coords: g.coords, acc, phase: t.index * 0.37 });
    }
    this.animate();
    this.declutter();

    const key = m.fitKey;
    if (key !== this.fitKey && this.el.clientWidth > 0) {
      this.fitKey = key;
      const ids = m.fitIds ?? [...m.sites.keys()];
      const pts = [[m.base.lat, m.base.lng], ...ids.map((id) => m.sites.get(id)).filter(Boolean).map((s) => [s.lat, s.lng])];
      // Линии рейсов по улицам тоже должны поместиться, а не только точки площадок.
      for (const r of m.routes) if (ids.includes(r.pointId)) pts.push(...geo(r.pointId).coords);
      this.map.fitBounds(L.latLngBounds(pts), { ...(m.fitPadding ?? { padding: [70, 70] }), maxZoom: 17, animate: false });
    }
  }

  animate() {
    cancelAnimationFrame(this.anim);
    if (!this.trucks.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const started = performance.now();
    const LOOP = 22000;
    const tick = (now) => {
      for (const t of this.trucks) {
        const f = (((now - started) / LOOP + t.phase) % 1 + 1) % 1;
        t.marker.setLatLng(pointAt(t.coords, t.acc, f));
      }
      this.anim = requestAnimationFrame(tick);
    };
    this.anim = requestAnimationFrame(tick);
  }

  /** Сфокусироваться на площадке (из списка или панели). */
  focus(pointId) {
    const s = this.model?.sites.get(pointId);
    if (this.mode === 'real' && s) this.map.panTo([s.lat, s.lng], { animate: true });
  }

  /* ---------------------------------------------- офлайн-схема */

  drawSvg(m) {
    const all = [m.base, ...[...m.sites.values()]];
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const pad = 120;
    const minX = Math.min(...xs) - pad;
    const maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad;
    const maxY = Math.max(...ys) + pad;
    const W = maxX - minX;
    const H = maxY - minY;
    const X = (x) => x - minX;
    const Y = (y) => maxY - y;
    const routes = [...m.routes]
      .map((r) => {
        const s = m.sites.get(r.pointId);
        const d = `M${X(m.base.x)},${Y(m.base.y)} L${X(s.x)},${Y(m.base.y)} L${X(s.x)},${Y(s.y)}`;
        if (r.kind === 'done') return `<path d="${d}" class="sv-done"/>`;
        if (r.kind === 'proposal') return `<path d="${d}" class="sv-prop"/>`;
        return `<path d="${d}" class="sv-plan" style="stroke:${TRUCK_COLORS[r.truck]}"/>`;
      })
      .join('');
    const grid = [];
    for (let gx = Math.ceil(minX / 160) * 160; gx < maxX; gx += 160) grid.push(`<path d="M${X(gx)},0V${H}"/>`);
    for (let gy = Math.ceil(minY / 160) * 160; gy < maxY; gy += 160) grid.push(`<path d="M0,${Y(gy)}H${W}"/>`);
    const marks = m.points
      .map((p) => {
        const s = m.sites.get(p.id);
        return `<foreignObject x="${X(s.x) - 1}" y="${Y(s.y) - 1}" width="2" height="2" overflow="visible"><div xmlns="http://www.w3.org/1999/xhtml" class="mk-wrap" data-select="${esc(p.id)}">${pointMarker(p)}</div></foreignObject>`;
      })
      .join('');
    this.el.innerHTML = `<svg class="map-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <rect width="${W}" height="${H}" class="sv-land"/>
      <g class="sv-grid">${grid.join('')}</g>
      ${routes}
      <foreignObject x="${X(m.base.x) - 1}" y="${Y(m.base.y) - 1}" width="2" height="2" overflow="visible"><div xmlns="http://www.w3.org/1999/xhtml" class="mk-wrap">${baseMarker(m.base)}</div></foreignObject>
      ${marks}
    </svg><div class="map-offline">${icon('map')} Нет сети — офлайн-схема кампуса. Расчёт работает без интернета.</div>`;
    this.el.querySelectorAll('[data-select]').forEach((el) => el.addEventListener('click', () => this.onSelect?.(el.dataset.select)));
  }
}

/** Расстояние петли по улицам, если маршрут уже загружен. */
export function loopDistance(base, site) {
  return routeCache.get(keyOf(base, site))?.distance ?? null;
}
