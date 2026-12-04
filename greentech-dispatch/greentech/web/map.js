"use strict";
// Объёмная (изометрическая) карта кампусов с контейнерами. Без библиотек: Canvas 2D.
// Здания, дороги, зелень — из OpenStreetMap (data/map/campus_map.json, собирает tools/build_campus_map.py).
// Заполнение и план берутся из диспетчерской (тот же браузер) или из готовой смены вуза.

const DISPATCH_KEY = "greentech-dispatch-v3";
const MAP_KEY = "greentech-map";
const K = 0.52;          // наклон камеры: насколько сжата глубина
const ZK = 0.92;         // масштаб высоты
const SUN = [0.55, 0.42]; // куда падает тень (на северо-восток), на 1 м высоты
const TO_SUN = norm([-0.62, -0.78]);
const URGENT = 85;
const ROUTE_COLORS = ["#1f63c6", "#8b3fc4"]; // Машина 1 — синий, Машина 2 — фиолетовый

const PALETTES = {
  white: { bg0: "#f7f9f8", ground: "#eef0ef", slab: ["#d9dedb", "#c9cfcb"], green: "#dbe8d3", sport: "#cfe3c5", sportLine: "#f6faf4",
    park: "#e4e7e5", water: "#a8c9e6", road: "#d2d6d8", curb: "#fbfcfc", foot: "#e2e6e4", dash: "#ffffff",
    roof: [253, 253, 253], wall: [236, 238, 239], campusRoof: [222, 243, 230], campusWall: [205, 233, 215],
    edge: "rgba(40,55,48,.20)", floor: "rgba(0,0,0,.055)", tree: "#f8f9f8", treeHi: "#ffffff", treeEdge: "rgba(0,0,0,.13)", trunk: "#b9c0bc", shadow: 0.14 },
  green: { bg0: "#f4f8f2", ground: "#f3f4f1", slab: ["#cfd8c9", "#bcc8b5"], green: "#86cf63", sport: "#6fbf57", sportLine: "#e9f7e2",
    park: "#e6e8e6", water: "#8fbde6", road: "#ffffff", curb: "#e3e6e3", foot: "#f7f8f6", dash: "#d7dbd8",
    roof: [255, 255, 255], wall: [242, 244, 243], campusRoof: [226, 246, 214], campusWall: [205, 236, 190],
    edge: "rgba(30,40,35,.45)", floor: "rgba(0,0,0,.05)", tree: "#3f8f3a", treeHi: "#5fae4f", treeEdge: "rgba(0,40,0,.25)", trunk: "#6b5a45", shadow: 0.12 },
};

const cv = document.getElementById("cv");
const ctx = cv.getContext("2d");
const shadowCv = document.createElement("canvas");
const sctx = shadowCv.getContext("2d");

let MAP = null, presets = [], latestReadings = {}, handled = new Set(), readingsNextId = Infinity;
let site = null, model = null; // model: контейнеры с состоянием и планом
const view = { rot: 45, rotTarget: 45, s: 1, fit: 1, px: 0, py: 0, W: 0, H: 0, dpr: 1, style: "white", labels: true, routes: true, sel: null };
let hits = [], frame = 0, pulseT = 0;

function norm(v) { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; }
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const vname = (id) => { const m = String(id).match(/\d+/); return m ? `Машина ${m[0]}` : id; };
const P = () => PALETTES[view.style];

// ------------------------------------------------------------------------------------ проекция
function proj(x, y, z = 0) {
  const r = view.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const u = x * c - y * s, v = x * s + y * c;
  return [view.W / 2 + view.px + u * view.s, view.H / 2 + view.py - v * view.s * K - z * view.s * ZK];
}
function depth(x, y) { const r = view.rot * Math.PI / 180; return x * Math.sin(r) + y * Math.cos(r); }
function groundTransform(c2) {
  const r = view.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), k = view.s, d = view.dpr;
  c2.setTransform(d * k * c, -d * k * K * s, -d * k * s, -d * k * K * c, d * (view.W / 2 + view.px), d * (view.H / 2 + view.py));
}
function rgb(c, k) { return `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`; }

// ------------------------------------------------------------------------------------ данные
function dispatcherState() {
  try { return JSON.parse(localStorage.getItem(DISPATCH_KEY)) || null; } catch (e) { return null; }
}

async function buildModel() {
  const ids = new Set(site.containers.map((c) => c.id));
  const d = dispatcherState();
  let state = null, source = "";
  if (d && d.state && d.state.points.some((p) => ids.has(p.id))) {
    state = d.state; source = "dispatch";
    // номера, которых на сервере ещё не было, — от старого журнала; их не учитываем
    handled = new Set((d.handledReadings || []).filter((id) => id < readingsNextId));
  } else {
    const p = presets.find((x) => x.state.points.some((pt) => ids.has(pt.id)));
    if (p) { state = p.state; source = "preset"; }
  }
  const preset = presets.find((x) => x.state.points.some((pt) => ids.has(pt.id)));
  let plan = null;
  if (state) {
    try {
      const r = await fetch("/api/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state, mode: "C" }) });
      plan = await r.json();
      if (!plan.ok) plan = null;
    } catch (e) { plan = null; }
  }
  const status = {};
  const routes = [];
  if (plan) {
    plan.vehicles.forEach((v, vi) => {
      v.done.forEach((it) => { status[it.point] = { kind: "done", veh: v.id }; });
      const order = v.route ? v.route.order : v.planned.map((it) => it.point);
      order.forEach((pid, i) => { status[pid] = { kind: "plan", veh: v.id, stop: i + 1 }; });
      if (order.length) {
        routes.push({ veh: v.id, n: vi, order, color: ROUTE_COLORS[vi % ROUTE_COLORS.length],
          start: v.route && v.route.start !== "выезд" ? v.route.start : null,
          length_m: v.route ? v.route.length_m : null, drive_min: v.route ? v.route.drive_min : null });
      }
    });
    for (const it of plan.postponed) status[it.point] = { kind: "left", reasons: it.reasons || [] };
  }
  const byId = Object.fromEntries((state ? state.points : []).map((p) => [p.id, p]));
  const items = site.containers.map((c) => {
    const p = byId[c.id];
    const base = p ? { ...c, name: p.name || c.name, material: p.material || c.material, fill: p.fill, mass: p.mass, time: p.time } : { ...c };
    base.inList = !!p;
    base.st = status[c.id] || { kind: p ? "none" : "absent" };
    const r = latestReadings[c.id];
    if (r && !handled.has(r.id) && Number(r.fill) !== Number(base.fill) && base.st.kind !== "done") base.incoming = r;
    return base;
  });
  model = { items, source, preset, plan, routes, vehicles: state ? state.vehicles : [] };
}

function colorOf(it) {
  if (it.st.kind === "done") return "#8e9994";
  if (it.fill >= URGENT) return "#d23f33";
  if (it.fill >= 60) return "#e39a1c";
  return "#2f9a55";
}

// ------------------------------------------------------------------------------------ рисование
function resize() {
  const r = cv.getBoundingClientRect();
  view.dpr = window.devicePixelRatio || 1;
  view.W = r.width; view.H = r.height;
  cv.width = Math.round(r.width * view.dpr); cv.height = Math.round(r.height * view.dpr);
  shadowCv.width = cv.width; shadowCv.height = cv.height;
}

// подогнать масштаб и сдвиг так, чтобы точки (с запасом pad) уместились в окне
function fitPoints(pts, pad, maxS) {
  const r = view.rot * Math.PI / 180;
  const us = [], vs = [];
  for (const [x, y] of pts) for (const [ox, oy] of [[-pad, -pad], [pad, -pad], [pad, pad], [-pad, pad]]) {
    us.push((x + ox) * Math.cos(r) - (y + oy) * Math.sin(r));
    vs.push((x + ox) * Math.sin(r) + (y + oy) * Math.cos(r));
  }
  const uw = Math.max(...us) - Math.min(...us), vh = (Math.max(...vs) - Math.min(...vs)) * K + 40;
  const s = Math.min((view.W - 40) / uw, (view.H - 150) / vh, maxS || Infinity);
  const uc = (Math.max(...us) + Math.min(...us)) / 2, vc = (Math.max(...vs) + Math.min(...vs)) / 2;
  return { s, px: -uc * s, py: vc * s * K + 35 };
}

function fitView(whole) {
  const corners = tilesOf().flatMap(tileCorners);
  const all = fitPoints(corners, tilesOf().length > 1 ? 25 : 0);
  view.fit = all.s;
  Object.assign(view, { s: all.s, px: all.px, py: all.py + 10 });
  if (whole || tilesOf().length > 1) return; // объединённый кампус — сразу оба острова
  // стартовый вид — здания вуза и контейнеры с запасом вокруг
  const pts = [];
  site.buildings.forEach((b) => { if (b.campus) pts.push(...b.p); });
  site.containers.forEach((c) => pts.push([c.x, c.y]));
  if (!pts.length) return;
  const near = fitPoints(pts, 70, view.fit * 5);
  if (near.s > view.fit) Object.assign(view, near);
}

function polyPath(c2, pts, close = true) {
  c2.beginPath();
  pts.forEach((p, i) => (i ? c2.lineTo(p[0], p[1]) : c2.moveTo(p[0], p[1])));
  if (close) c2.closePath();
}

// подложка участка: один квадрат или несколько «островов» (объединённые кампусы)
function tilesOf() { return site.tiles || [{ c: [0, 0], h: site.half }]; }
function tileCorners(t) {
  const [x, y] = t.c, h = t.h;
  return [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]];
}
function tilesPath(c2) {
  c2.beginPath();
  for (const t of tilesOf()) c2.rect(t.c[0] - t.h, t.c[1] - t.h, 2 * t.h, 2 * t.h);
}

function drawLinkGround() {
  const L = site.link;
  if (!L) return;
  const pal = P();
  ctx.lineCap = "round";
  if (L.kind === "road") { // условная дорога между островами
    ctx.strokeStyle = pal.slab[1]; ctx.lineWidth = 26; polyPath(ctx, [L.a, L.b], false); ctx.stroke();
    ctx.strokeStyle = pal.curb; ctx.lineWidth = 20; ctx.stroke();
    ctx.strokeStyle = pal.road === "#ffffff" ? "#dfe3e0" : pal.road; ctx.lineWidth = 15; ctx.stroke();
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 0.8; ctx.setLineDash([8, 7]); ctx.stroke();
    ctx.setLineDash([]);
  } else { // пешеходный путь в настоящем масштабе
    ctx.strokeStyle = "rgba(31,107,69,.85)"; ctx.lineWidth = 3; ctx.setLineDash([6, 6]);
    polyPath(ctx, [L.a, L.b], false); ctx.stroke(); ctx.setLineDash([]);
  }
}

function drawGround() {
  const pal = P();
  // плита-основание макета — у каждого острова свои видимые стенки
  const T = 9;
  const r = view.rot * Math.PI / 180;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  for (const t of tilesOf()) {
    const corners = tileCorners(t);
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const n = [b[1] - a[1], -(b[0] - a[0])];
      const nv = n[0] * Math.sin(r) + n[1] * Math.cos(r);
      if (nv >= 0) continue;
      const q = [proj(a[0], a[1], 0), proj(b[0], b[1], 0), proj(b[0], b[1], -T), proj(a[0], a[1], -T)];
      polyPath(ctx, q);
      const lam = Math.max(0, (n[0] * TO_SUN[0] + n[1] * TO_SUN[1]) / Math.hypot(n[0], n[1]));
      ctx.fillStyle = lam > 0.3 ? pal.slab[0] : pal.slab[1];
      ctx.fill();
    }
  }
  groundTransform(ctx);
  if (site.link && site.link.kind === "road") drawLinkGround();
  ctx.save();
  tilesPath(ctx);
  ctx.fillStyle = pal.ground; ctx.fill();
  ctx.clip();
  const fillAll = (list, color) => { ctx.fillStyle = color; list.forEach((p) => { polyPath(ctx, p); ctx.fill(); }); };
  fillAll(site.parking, pal.park);
  fillAll(site.green, pal.green);
  fillAll(site.sport, pal.sport);
  ctx.strokeStyle = pal.sportLine; ctx.lineWidth = 0.8;
  site.sport.forEach((p) => { polyPath(ctx, p); ctx.stroke(); });
  fillAll(site.water, pal.water);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const roads = site.roads;
  const stroke = (filter, width, color, dash) => {
    ctx.strokeStyle = color; ctx.setLineDash(dash || []);
    for (const r of roads) {
      if (!filter(r)) continue;
      ctx.lineWidth = width(r);
      polyPath(ctx, r.l, false); ctx.stroke();
    }
  };
  stroke((r) => r.k === "water", (r) => r.w, pal.water);
  stroke((r) => r.k === "foot", (r) => r.w, pal.foot);
  stroke((r) => r.k === "car", (r) => r.w + 3.2, pal.curb);
  stroke((r) => r.k === "car", (r) => r.w, pal.road);
  stroke((r) => r.k === "car" && r.major, () => 0.35, pal.dash, [3, 3]);
  stroke((r) => r.k === "car" && !r.major && r.w >= 6, () => 0.25, pal.dash, [1.5, 2.5]);
  ctx.setLineDash([]);
  if (site.link && site.link.kind === "walk") drawLinkGround();
  ctx.restore();
}

function drawShadows() {
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, shadowCv.width, shadowCv.height);
  groundTransform(sctx);
  sctx.save();
  tilesPath(sctx); sctx.clip();
  sctx.fillStyle = "#000";
  for (const b of site.buildings) {
    const ox = SUN[0] * b.h, oy = SUN[1] * b.h, p = b.p;
    sctx.beginPath();
    p.forEach((q, i) => (i ? sctx.lineTo(q[0] + ox, q[1] + oy) : sctx.moveTo(q[0] + ox, q[1] + oy)));
    sctx.closePath(); sctx.fill();
    for (let i = 0; i < p.length; i++) {
      const a = p[i], c = p[(i + 1) % p.length];
      sctx.beginPath();
      sctx.moveTo(a[0], a[1]); sctx.lineTo(c[0], c[1]); sctx.lineTo(c[0] + ox, c[1] + oy); sctx.lineTo(a[0] + ox, a[1] + oy);
      sctx.closePath(); sctx.fill();
    }
  }
  if (view.s > 0.45) {
    for (const t of site.trees) {
      sctx.beginPath(); sctx.ellipse(t[0] + SUN[0] * 4, t[1] + SUN[1] * 4, 2.6, 2.6, 0, 0, 7); sctx.fill();
    }
  }
  sctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = P().shadow;
  ctx.drawImage(shadowCv, 0, 0);
  ctx.globalAlpha = 1;
}

function drawBox(poly, h, roofC, wallC, edge, floors) {
  const r = view.rot * Math.PI / 180, sn = Math.sin(r), cs = Math.cos(r);
  const walls = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 0.01) continue;
    const nx = dy / L, ny = -dx / L;
    if (nx * sn + ny * cs >= 0) continue;
    walls.push({ a, b, nx, ny, d: depth((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) });
  }
  walls.sort((p, q) => q.d - p.d);
  for (const w of walls) {
    const lam = Math.max(0, w.nx * TO_SUN[0] + w.ny * TO_SUN[1]);
    const q = [proj(w.a[0], w.a[1], 0), proj(w.b[0], w.b[1], 0), proj(w.b[0], w.b[1], h), proj(w.a[0], w.a[1], h)];
    polyPath(ctx, q);
    ctx.fillStyle = rgb(wallC, 0.80 + 0.17 * lam);
    ctx.fill();
    if (floors && h > 7 && view.s > 0.9) {
      ctx.strokeStyle = P().floor; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let z = 3.3; z < h - 1; z += 3.3) {
        const p1 = proj(w.a[0], w.a[1], z), p2 = proj(w.b[0], w.b[1], z);
        ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = edge; ctx.lineWidth = 0.8;
    ctx.stroke(new Path2D(`M${q[0]}L${q[1]}L${q[2]}L${q[3]}Z`));
  }
  const top = poly.map((p) => proj(p[0], p[1], h));
  polyPath(ctx, top);
  ctx.fillStyle = rgb(roofC, 1); ctx.fill();
  ctx.strokeStyle = edge; ctx.lineWidth = 0.9; ctx.stroke();
  return top;
}

function drawTree(t) {
  const pal = P();
  const r = Math.max(1.2, 2.5 * view.s);
  const base = proj(t[0], t[1], 0), c = proj(t[0], t[1], 4.4);
  if (r > 2) {
    ctx.strokeStyle = pal.trunk; ctx.lineWidth = Math.max(1, 0.35 * view.s);
    ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, 7);
  ctx.fillStyle = pal.tree; ctx.fill();
  if (r > 3) {
    ctx.strokeStyle = pal.treeEdge; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.beginPath(); ctx.arc(c[0] - r * 0.3, c[1] - r * 0.3, r * 0.45, 0, 7);
    ctx.fillStyle = pal.treeHi; ctx.fill();
  }
}

function containerSize() { return Math.max(1, 10 / (view.s * 2.4)); }

function drawContainer(it) {
  const E = containerSize();
  const a = 1.3 * E, b = 0.9 * E, h = 1.5 * E;
  const col = hexRgb(colorOf(it));
  const poly = [[it.x - a, it.y - b], [it.x + a, it.y - b], [it.x + a, it.y + b], [it.x - a, it.y + b]];
  const top = drawBox(poly, h, col.map((v) => v * 0.85), col, "rgba(0,0,0,.35)", false);
  it._top = proj(it.x, it.y, h);
  it._box = top;
}
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawLabels() {
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  hits = [];
  const placed = [];
  const overlaps = (r) => placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
  const pill = (text, x, y, bg, fg, font) => {
    ctx.font = font; const w = ctx.measureText(text).width + 20, h = 28;
    const rr = { x: x - w / 2, y: y - h / 2, w, h };
    if (overlaps(rr)) return false;
    placed.push(rr);
    ctx.fillStyle = bg; roundRect(rr.x, rr.y, w, h, 9); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, x, y + 1);
    return true;
  };
  // подпись расстояния между частями кампуса и названия островов
  if (site.link) {
    const L = site.link, m = proj((L.a[0] + L.b[0]) / 2, (L.a[1] + L.b[1]) / 2, 0);
    pill((L.kind === "road" ? "🚗 " : "🚶 ") + L.label, m[0], m[1] - 22, "rgba(29,42,36,.88)", "#fff", "600 14px system-ui, Segoe UI, sans-serif");
  }
  for (const t of tilesOf()) {
    if (!t.label) continue;
    const near = tileCorners(t).reduce((a, b) => (depth(b[0], b[1]) < depth(a[0], a[1]) ? b : a));
    const p = proj(near[0], near[1], -9);
    pill(t.label, p[0], p[1] + 24, "#ffffff", "#1d2a24", "700 15px system-ui, Segoe UI, sans-serif");
  }
  // подписи корпусов вуза
  const seen = new Set();
  ctx.font = "600 14px system-ui, Segoe UI, sans-serif";
  for (const b of site.buildings) {
    if (!b.campus || seen.has(b.name)) continue;
    seen.add(b.name);
    const c = centroid(b.p), p = proj(c[0], c[1], b.h + 6);
    const t = "🎓 " + b.name, w = ctx.measureText(t).width + 18;
    if (overlaps({ x: p[0] - w / 2, y: p[1] - 30, w, h: 26 })) continue;
    placed.push({ x: p[0] - w / 2, y: p[1] - 30, w, h: 26 });
    ctx.fillStyle = "rgba(31,107,69,.93)"; roundRect(p[0] - w / 2, p[1] - 30, w, 26, 8); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(t, p[0], p[1] - 17);
  }
  // контейнеры: сначала выбранный и самые срочные, подписи не накладываются друг на друга
  const items = [...model.items].sort((a, b) => (b.id === view.sel) - (a.id === view.sel) || b.fill - a.fill);
  for (const it of items) {
    if (!it._top) continue;
    const sel = view.sel === it.id;
    const [x, y] = it._top;
    if (it.incoming) {
      const k = (pulseT % 1600) / 1600;
      ctx.strokeStyle = `rgba(31,79,154,${1 - k})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y + 6, 10 + 26 * k, (10 + 26 * k) * K, 0, 0, 7); ctx.stroke();
    }
    hits.push({ id: it.id, x: x - 16, y: y - 8, w: 32, h: 28 });
    if (!view.labels && !sel) continue;
    const veh = it.st.kind === "plan" ? ` · ${it.st.veh} №${it.st.stop}` : it.st.kind === "done" ? " · ✓" : "";
    const t = `${it.id} · ${it.fill}%${veh}`;
    ctx.font = sel ? "700 16px system-ui, Segoe UI, sans-serif" : "700 14px system-ui, Segoe UI, sans-serif";
    const w = ctx.measureText(t).width + 16, hh = sel ? 28 : 24;
    let by = y - hh - 12, lift = 0;
    while (overlaps({ x: x - w / 2, y: by, w, h: hh }) && lift < 4) { by -= hh + 4; lift++; }
    if (overlaps({ x: x - w / 2, y: by, w, h: hh })) continue; // места нет — подпись появится при приближении
    placed.push({ x: x - w / 2, y: by, w, h: hh });
    if (lift) { // выноска до контейнера
      ctx.strokeStyle = colorOf(it); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, by + hh); ctx.lineTo(x, y - 6); ctx.stroke();
    }
    ctx.fillStyle = colorOf(it);
    roundRect(x - w / 2, by, w, hh, 7); ctx.fill();
    if (sel) { ctx.strokeStyle = "#102018"; ctx.lineWidth = 2.5; ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(x - 6, by + hh); ctx.lineTo(x + 6, by + hh); ctx.lineTo(x, by + hh + 8); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(t, x, by + hh / 2 + 1);
    hits.push({ id: it.id, x: x - w / 2, y: by, w, h: hh + 8 });
    if (it.incoming) {
      const t2 = `📥 ${it.incoming.fill}%`;
      ctx.font = "700 13px system-ui, Segoe UI, sans-serif";
      const w2 = ctx.measureText(t2).width + 12;
      ctx.fillStyle = "#1f4f9a"; roundRect(x + w / 2 + 4, by + 2, w2, 20, 6); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.fillText(t2, x + w / 2 + 4 + w2 / 2, by + 12);
    }
  }
  drawCompass();
}

function drawCompass() {
  const cx = view.W - 100, cy = view.H - 44;
  const o = proj(0, 0, 0), n = proj(0, 100, 0);
  const dx = n[0] - o[0], dy = n[1] - o[1], L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.strokeStyle = "#d7dcd9"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#d23f33";
  ctx.beginPath(); ctx.moveTo(cx + ux * 17, cy + uy * 17); ctx.lineTo(cx - uy * 6, cy + ux * 6); ctx.lineTo(cx + uy * 6, cy - ux * 6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#8e9994";
  ctx.beginPath(); ctx.moveTo(cx - ux * 17, cy - uy * 17); ctx.lineTo(cx - uy * 6, cy + ux * 6); ctx.lineTo(cx + uy * 6, cy - ux * 6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#1d2a24"; ctx.font = "700 12px system-ui"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("С", cx + ux * 31, cy + uy * 31);
}

function centroid(p) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length], f = x1 * y2 - x2 * y1;
    a += f; x += (x1 + x2) * f; y += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-6) return p[0];
  return [x / (3 * a), y / (3 * a)];
}

function render() {
  frame = 0;
  if (!site || !model) return;
  const pal = P();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  drawGround();
  drawShadows();
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const objs = [];
  for (const b of site.buildings) { const c = b._c || (b._c = centroid(b.p)); objs.push({ d: depth(c[0], c[1]), b }); }
  if (view.s > 0.3) for (const t of site.trees) objs.push({ d: depth(t[0], t[1]), t });
  for (const it of model.items) objs.push({ d: depth(it.x, it.y) - 0.01, it });
  objs.sort((a, b) => b.d - a.d);
  for (const o of objs) {
    if (o.b) {
      const camp = o.b.campus;
      drawBox(o.b.p, o.b.h, camp ? pal.campusRoof : pal.roof, camp ? pal.campusWall : pal.wall,
        camp ? "rgba(31,107,69,.65)" : pal.edge, true);
    } else if (o.t) drawTree(o.t);
    else drawContainer(o.it);
  }
  drawRoutes();
  drawLabels();
}

// маршруты машин: выезд → остановки по порядку → выезд; линия по земле поверх зданий, чтобы её было видно
function drawRoutes() {
  if (!model.routes || !model.routes.length || !view.routes) return;
  const byId = Object.fromEntries(model.items.map((it) => [it.id, it]));
  const dep = site.depot ? [site.depot.x, site.depot.y] : null;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  model.routes.forEach((r, ri) => {
    const off = (ri - (model.routes.length - 1) / 2) * 3; // две линии рядом не сливаются
    const pts = [];
    const startIt = r.start && byId[r.start];
    if (startIt) pts.push([startIt.x, startIt.y]); else if (dep) pts.push(dep);
    r.order.forEach((id) => { if (byId[id]) pts.push([byId[id].x, byId[id].y]); });
    if (dep) pts.push(dep);
    if (pts.length < 2) return;
    const sp = pts.map((p) => { const q = proj(p[0], p[1], 1.5); return [q[0] + off, q[1] + off]; });
    ctx.beginPath(); sp.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.setLineDash([]); ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 8; ctx.stroke();
    ctx.setLineDash([14, 8]); ctx.strokeStyle = r.color; ctx.lineWidth = 4.5; ctx.stroke();
    ctx.setLineDash([]);
    // стрелки направления посередине участков
    for (let i = 0; i < sp.length - 1; i++) {
      const [x1, y1] = sp[i], [x2, y2] = sp[i + 1], L = Math.hypot(x2 - x1, y2 - y1);
      if (L < 46) continue;
      const ux = (x2 - x1) / L, uy = (y2 - y1) / L, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      ctx.fillStyle = r.color; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(mx + ux * 9, my + uy * 9); ctx.lineTo(mx - ux * 7 - uy * 7, my - uy * 7 + ux * 7);
      ctx.lineTo(mx - ux * 7 + uy * 7, my - uy * 7 - ux * 7); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // номера остановок у контейнеров
    ctx.font = "800 13px system-ui, Segoe UI, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    r.order.forEach((id, i) => {
      const it = byId[id];
      if (!it) return;
      const q = proj(it.x, it.y, 0);
      const x = q[0] + 15, y = q[1] + 9;
      ctx.fillStyle = r.color; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.fillText(String(i + 1), x, y + 1);
    });
  });
  if (dep) { // точка выезда
    const q = proj(dep[0], dep[1], 0);
    ctx.fillStyle = "#1d2a24"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(q[0], q[1], 12, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = "13px system-ui"; ctx.fillStyle = "#fff"; ctx.fillText("🏁", q[0], q[1] + 1);
  }
}

function requestRender() { if (!frame) frame = requestAnimationFrame(render); }

function animate(ts) {
  pulseT = ts;
  if (Math.abs(view.rot - view.rotTarget) > 0.05) {
    view.rot += (view.rotTarget - view.rot) * 0.18;
    if (Math.abs(view.rot - view.rotTarget) <= 0.05) view.rot = view.rotTarget;
    requestRender();
  } else if (model && model.items.some((i) => i.incoming)) requestRender();
  requestAnimationFrame(animate);
}

// ------------------------------------------------------------------------------------ боковая панель
function reasonText(r) {
  const parts = [];
  if (r.mass_over > 0) parts.push(`${r.mass_over} кг`);
  if (r.time_over > 0) parts.push(`${r.time_over} мин`);
  return parts.length ? `${vname(r.vehicle)}: не хватает ${parts.join(" и ")}` : `${vname(r.vehicle)}: ${r.text || "машина занята"}`;
}

function statusTag(it) {
  const s = it.st;
  if (s.kind === "done") return `<span class="tag">✓ забран (${esc(vname(s.veh))})</span>`;
  if (s.kind === "plan") return `<span class="tag plan">🚛 ${esc(vname(s.veh))}, остановка ${s.stop}</span>`;
  if (s.kind === "left") return `<span class="tag left">не поместился сегодня</span>`;
  if (s.kind === "absent") return `<span class="tag">нет в диспетчерской</span>`;
  return "";
}

function renderSide() {
  const items = model.items;
  const urgent = items.filter((i) => i.fill >= URGENT && i.st.kind !== "done");
  const planned = items.filter((i) => i.st.kind === "plan");
  const done = items.filter((i) => i.st.kind === "done");
  const urgentPlanned = urgent.filter((i) => i.st.kind === "plan");
  const kg = planned.reduce((s, i) => s + Number(i.mass || 0), 0);
  const srcText = model.source === "dispatch"
    ? "Данные из диспетчерской: заполнение и план совпадают с тем, что видит диспетчер."
    : "Показана готовая смена этого вуза. Откройте её в диспетчерской, чтобы менять заполнение и отмечать вывоз.";
  const sorted = [...items].sort((a, b) => (b.fill >= URGENT) - (a.fill >= URGENT) || b.fill - a.fill);
  const sel = items.find((i) => i.id === view.sel);
  const openHref = model.source === "dispatch" ? "/" : model.preset ? `/?open=${encodeURIComponent(model.preset.key)}` : "/";
  $("#side").innerHTML = `
    <h1>${esc(site.title)}</h1>
    <div class="addr">${esc(site.city)}, ${esc(site.address)}</div>
    ${site.note ? `<p class="note sitenote">ℹ ${esc(site.note)}</p>` : ""}
    <div class="summary">
      <div>Срочных (заполнены на ${URGENT}% и больше): <b>${urgent.length}</b> из ${items.length - done.length}</div>
      <div>Сегодня забираем срочных: <b>${urgentPlanned.length}</b> из ${urgent.length}${planned.length ? ` · всего ${planned.length} конт., ${kg} кг` : ""}</div>
      ${done.length ? `<div>Уже забрали: ${done.map((i) => esc(i.id)).join(", ")}</div>` : ""}
      <div class="src">${esc(srcText)}</div>
    </div>
    ${model.routes.length ? `<div class="routes"><b>🤖 Маршрут на сегодня</b>${model.routes.map((r) => `
      <div class="rt" style="border-color:${r.color}"><b style="color:${r.color}">${esc(vname(r.veh))}</b>:
        ${r.start ? `📍${esc(r.start)}` : "🏁"} → ${r.order.map(esc).join(" → ")} → 🏁
        ${r.length_m ? `<span class="muted">· ≈ ${r.length_m < 1000 ? r.length_m + " м" : (r.length_m / 1000).toFixed(1).replace(".", ",") + " км"}, ~${r.drive_min} мин за рулём</span>` : ""}</div>`).join("")}
      <div class="muted small">Порядок — самый короткий путь; срочные — в начале, если крюк небольшой. 🏁 — точка выезда (условная).</div></div>` : ""}
    <a class="btn" href="${openHref}">${model.source === "dispatch" ? "Перейти в диспетчерскую" : "Открыть эту смену в диспетчерской"}</a>
    ${sel ? cardHtml(sel) : `<p class="note">Нажмите на контейнер на карте или в списке, чтобы увидеть подробности.</p>`}
    <div class="legend">
      <span><i class="dot" style="background:#d23f33"></i>срочно, ${URGENT}–100%</span>
      <span><i class="dot" style="background:#e39a1c"></i>скоро, 60–84%</span>
      <span><i class="dot" style="background:#2f9a55"></i>можно позже</span>
      <span><i class="dot" style="background:#8e9994"></i>уже забрали</span>
      <span><i class="dot" style="background:#cdeed7;border:1px solid #1f6b45"></i>здание вуза</span>
      <span><i class="dot" style="background:#1f4f9a"></i>📥 новое показание</span>
    </div>
    <h3>Контейнеры (${items.length})</h3>
    <div class="list">${sorted.map((it) => `
      <button class="row${it.id === view.sel ? " sel" : ""}" data-id="${esc(it.id)}">
        <i class="dot" style="background:${colorOf(it)}"></i>
        <span><b>${esc(it.id)}</b> · ${esc(it.material)}<div class="nm">${esc(it.name)}</div>
          <div class="bar"><i style="width:${Math.min(100, it.fill)}%;background:${colorOf(it)}"></i></div>
          ${statusTag(it)} ${it.incoming ? `<span class="tag inc">📥 пришло ${esc(it.incoming.fill)}%</span>` : ""}</span>
        <span class="pct">${esc(it.fill)}%</span>
      </button>`).join("")}</div>
    <h3>Как это работает</h3>
    <p class="note">Здания, дороги и зелень взяты из OpenStreetMap. Места контейнеров, заполнение, вес и время — учебные.
      Каждый контейнер можно отметить по QR-коду: телефон откроет страницу с кнопками «Пустой … Переполнен», и через несколько секунд
      показание появится и здесь (синий круг), и в диспетчерской.</p>`;
}

function cardHtml(it) {
  const s = it.st;
  let why = "";
  if (s.kind === "left" && s.reasons.length) why = `<div class="why">Почему не сегодня: ${s.reasons.map((r) => esc(reasonText(r))).join("; ")}</div>`;
  const rep = `/report?id=${encodeURIComponent(it.id)}&name=${encodeURIComponent(it.name.slice(0, 20))}`;
  return `<div class="card">
    <h2>${esc(it.id)} · ${esc(it.material)}</h2>
    <div>${esc(it.name)}</div>
    <dl>
      <dt>Заполнен</dt><dd style="color:${colorOf(it)}">${esc(it.fill)}%${it.fill >= URGENT ? " — срочно" : ""}</dd>
      <dt>Вес</dt><dd>${esc(it.mass)} кг</dd>
      <dt>Поездка</dt><dd>${esc(it.time)} мин туда и обратно</dd>
      <dt>План</dt><dd>${statusTag(it) || "—"}</dd>
    </dl>
    ${why}
    ${it.incoming ? `<div class="why" style="background:#e4efff;color:#1f4f9a">📥 Пришло новое показание: ${esc(it.incoming.fill)}%. Примите его в диспетчерской.</div>` : ""}
    <a class="btn ghost" href="${rep}" target="_blank" rel="noopener">📱 Отметить заполнение (как по QR)</a>
  </div>`;
}

// ------------------------------------------------------------------------------------ управление
function renderSiteButtons() {
  $("#sites").innerHTML = MAP.sites.map((s) => {
    const sub = s.title.split(" — ")[1] || s.title;
    const n = s.buildings.filter((b) => b.campus).length;
    const small = sub.length <= 26 ? sub : s.tiles && s.tiles.length > 1 ? `все корпуса · ${n} зданий` : s.address.split(";")[0];
    return `<button class="sitebtn" data-site="${esc(s.key)}" aria-pressed="${s === site}">${esc(s.uni)}<small>${esc(s.city)} · ${esc(small)}</small></button>`;
  }).join("");
}

async function openSite(key, keepView) {
  site = MAP.sites.find((s) => s.key === key) || MAP.sites[0];
  localStorage.setItem(MAP_KEY, JSON.stringify({ site: site.key, style: view.style, labels: view.labels }));
  const u = new URL(location.href); u.searchParams.set("site", site.key); history.replaceState(null, "", u);
  renderSiteButtons();
  await buildModel();
  if (!keepView) { view.sel = null; fitView(); }
  renderSide();
  requestRender();
}

function focusOn(id) {
  const it = model.items.find((i) => i.id === id);
  if (!it) return;
  view.sel = id;
  const r = view.rot * Math.PI / 180;
  view.s = Math.max(view.s, view.fit * 2.6, (Math.min(view.W, view.H * 1.6) - 40) / 700);
  const u = it.x * Math.cos(r) - it.y * Math.sin(r), v = it.x * Math.sin(r) + it.y * Math.cos(r);
  view.px = -u * view.s; view.py = v * view.s * K + 40;
  renderSide(); requestRender();
}

function zoomAt(f, mx, my) {
  const ns = Math.min(Math.max(view.fit * 14, 6), Math.max(view.fit * 0.6, view.s * f));
  f = ns / view.s;
  const cx = view.W / 2, cy = view.H / 2;
  view.px = mx - cx - (mx - cx - view.px) * f;
  view.py = my - cy - (my - cy - view.py) * f;
  view.s = ns;
  requestRender();
}

function hitTest(x, y) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i];
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h.id;
  }
  return null;
}

let drag = null;
cv.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, px: view.px, py: view.py, moved: 0 }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener("pointermove", (e) => {
  const r = cv.getBoundingClientRect();
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
    if (drag.moved > 4) { cv.classList.add("drag"); view.px = drag.px + dx; view.py = drag.py + dy; requestRender(); }
  } else {
    cv.style.cursor = hitTest(e.clientX - r.left, e.clientY - r.top) ? "pointer" : "";
  }
});
cv.addEventListener("pointerup", (e) => {
  const r = cv.getBoundingClientRect();
  if (drag && drag.moved <= 4) {
    const id = hitTest(e.clientX - r.left, e.clientY - r.top);
    view.sel = id; renderSide(); requestRender();
  }
  drag = null; cv.classList.remove("drag");
});
cv.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = cv.getBoundingClientRect();
  zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

$("#rotL").onclick = () => { view.rotTarget -= 45; requestRender(); };
$("#rotR").onclick = () => { view.rotTarget += 45; requestRender(); };
$("#zin").onclick = () => zoomAt(1.3, view.W / 2, view.H / 2);
$("#zout").onclick = () => zoomAt(1 / 1.3, view.W / 2, view.H / 2);
let wholeNext = true;
$("#reset").onclick = () => {
  view.rotTarget = 45; view.rot = 45; fitView(wholeNext); wholeNext = !wholeNext;
  $("#reset").title = wholeNext ? "Весь участок" : "Ближе к вузу"; requestRender();
};
document.querySelectorAll(".styles button").forEach((b) => b.onclick = () => {
  if (b.dataset.style === "labels") { view.labels = !view.labels; b.setAttribute("aria-pressed", view.labels); }
  else if (b.dataset.style === "routes") { view.routes = !view.routes; b.setAttribute("aria-pressed", view.routes); }
  else {
    view.style = b.dataset.style;
    document.querySelectorAll(".styles [data-style=white], .styles [data-style=green]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  }
  localStorage.setItem(MAP_KEY, JSON.stringify({ site: site.key, style: view.style, labels: view.labels }));
  requestRender();
});
$("#sites").addEventListener("click", (e) => { const b = e.target.closest("[data-site]"); if (b) openSite(b.dataset.site); });
$("#side").addEventListener("click", (e) => { const b = e.target.closest(".row[data-id]"); if (b) focusOn(b.dataset.id); });
window.addEventListener("resize", () => { resize(); requestRender(); });
// диспетчерская в соседней вкладке что-то изменила — перерисовать
window.addEventListener("storage", async (e) => { if (e.key === DISPATCH_KEY && site) { await buildModel(); renderSide(); requestRender(); } });

async function pollReadings() {
  try {
    const d = await (await fetch("/api/readings?after=0&limit=1")).json();
    const before = JSON.stringify(latestReadings);
    latestReadings = d.latest || {};
    if (d.next_id !== undefined) readingsNextId = d.next_id;
    if (site && before !== JSON.stringify(latestReadings)) { await buildModel(); renderSide(); requestRender(); }
  } catch (e) { /* сервер недоступен — карта работает с последними данными */ }
}

async function init() {
  try {
    const [m, p] = await Promise.all([fetch("/api/map"), fetch("/api/presets")]);
    if (!m.ok) throw new Error((await m.json()).error);
    MAP = await m.json(); presets = await p.json();
  } catch (e) {
    $("#side").innerHTML = `<div class="err">Не удалось загрузить карту: ${esc(e.message)}</div>`;
    return;
  }
  const saved = (() => { try { return JSON.parse(localStorage.getItem(MAP_KEY)) || {}; } catch (e) { return {}; } })();
  if (saved.style && PALETTES[saved.style]) view.style = saved.style;
  if (saved.labels === false) view.labels = false;
  document.querySelectorAll(".styles button").forEach((b) => b.setAttribute("aria-pressed",
    b.dataset.style === "labels" ? view.labels : b.dataset.style === "routes" ? view.routes : b.dataset.style === view.style));
  resize();
  try {
    const d = await (await fetch("/api/readings?after=0&limit=1")).json();
    latestReadings = d.latest || {};
    if (d.next_id !== undefined) readingsNextId = d.next_id;
  } catch (e) { latestReadings = {}; }
  const key = new URLSearchParams(location.search).get("site") || saved.site;
  await openSite(key);
  requestAnimationFrame(animate);
  setInterval(pollReadings, 5000);
}
init();
