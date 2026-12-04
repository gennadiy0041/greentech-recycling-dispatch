"use strict";
// Диспетчерская: состояние смены на клиенте, расчёт — на сервере (/api/plan, совместный режим C).
// Экран рассчитан на работников любого возраста: крупно, по шагам, простыми словами.
const LS_KEY = "greentech-dispatch-v3";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (x) => (x === null || x === undefined || x === "" ? "—" : String(x));
const COMPARE_HINT = "A — по порядку кодов, B — сначала машина 2, потом машина 1, C — сразу на обе машины (так работает план).";

let state = null;        // {points, vehicles, done}
let lastResult = null;   // последний правильный план вместе с его условиями
let log = [];            // история действий
let presets = [];
let presetKey = null;
let pending = [];        // изменения, ещё не применённые (если автообновление выключено)
let helpSeen = false;
const spareVehicle = { id: "М2", mass_limit: 45, time_limit: 35 };
// показания с мест (QR и датчики) — приходят на сервер, диспетчер принимает их в таблицу
let readingsFeed = [];       // последние показания (для журнала)
let readingsLatest = {};     // последнее показание по каждому контейнеру
let handledReadings = new Set(); // id показаний, которые уже приняты или отклонены
let lastReadingId = 0;
let serverInfo = null;

// ------------------------------------------------------------------ подписи
function vIndex(id) { return state ? state.vehicles.findIndex((v) => v.id === id) : -1; }
function vname(id) { const i = vIndex(id); return i >= 0 ? `Машина ${i + 1}` : `Машина ${id}`; }
function pname(p) { return p.name ? `${p.point ?? p.id} · ${p.name}` : `${p.point ?? p.id}`; }
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};
const conts = (n) => `${n} ${plural(n, "контейнер", "контейнера", "контейнеров")}`;

function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

// ------------------------------------------------------------------ хранение
function save() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ state, lastResult, log, presetKey, pending, helpSeen,
      auto: $("#autoRecalc").checked, autoAccept: $("#autoAccept").checked,
      handledReadings: [...handledReadings].slice(-1000) }));
  } catch (e) { $("#status").textContent = "Не удалось сохранить данные в браузере."; }
}
function restore() {
  try {
    const d = JSON.parse(localStorage.getItem(LS_KEY));
    if (d && d.state) {
      state = d.state; lastResult = d.lastResult; log = d.log || []; presetKey = d.presetKey;
      pending = d.pending || []; helpSeen = !!d.helpSeen;
      $("#autoRecalc").checked = d.auto !== false;
      $("#autoAccept").checked = !!d.autoAccept;
      handledReadings = new Set(d.handledReadings || []);
      return true;
    }
  } catch (e) { /* пусто или повреждено */ }
  return false;
}

// ------------------------------------------------------------------ шаг 1 и 2: ввод
function numOrRaw(v) {
  const t = String(v).trim().replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : String(v).trim();
}

function renderVehicles() {
  $("#vehiclesForm").innerHTML = state.vehicles.map((v, j) => `
    <div class="vbox">
      <h3>🚛 Машина ${j + 1}</h3>
      <label>Сколько может увезти, кг
        <input inputmode="decimal" data-field="vehicles[${j}].mass_limit" data-v="${j}" data-k="mass_limit" value="${esc(v.mass_limit ?? "")}" aria-label="Машина ${j + 1}: сколько может увезти, кг"></label>
      <label>Сколько минут на смену
        <input inputmode="decimal" data-field="vehicles[${j}].time_limit" data-v="${j}" data-k="time_limit" value="${esc(v.time_limit ?? "")}" aria-label="Машина ${j + 1}: сколько минут на смену"></label>
      <div class="used" data-vused="${esc(v.id)}"></div>
    </div>`).join("");
  $("#fleet1").classList.toggle("on", state.vehicles.length === 1);
  $("#fleet2").classList.toggle("on", state.vehicles.length === 2);
}

function doneOf(pid) { return state.done.find((d) => d.point === pid); }

function renderPoints() {
  $("#pointsBody").innerHTML = state.points.map((p, i) => {
    const d = doneOf(p.id);
    const dis = d ? "disabled" : "";
    const urgent = typeof p.fill === "number" && p.fill >= 85;
    const mark = d ? `<span class="badge ok">✓ Забран · ${esc(vname(d.vehicle))}</span>`
      : urgent ? '<span class="badge urgent">⚠ СРОЧНО</span>' : '<span class="badge plain">можно позже</span>';
    return `<tr class="${d ? "done" : ""}" data-row-pid="${esc(p.id)}">
      <td class="id"><input data-field="points[${i}].id" data-p="${i}" data-k="id" value="${esc(p.id)}" ${dis} aria-label="Код контейнера"></td>
      <td><input data-p="${i}" data-k="name" value="${esc(p.name)}" ${dis} placeholder="например, Корпус 1" aria-label="Где стоит"></td>
      <td><input data-p="${i}" data-k="material" value="${esc(p.material)}" ${dis} placeholder="бумага, пластик…" aria-label="Что лежит"></td>
      <td class="num"><input inputmode="decimal" data-field="points[${i}].fill" data-p="${i}" data-k="fill" value="${esc(p.fill ?? "")}" ${dis} aria-label="Заполнен на сколько процентов"></td>
      <td class="num"><input inputmode="decimal" data-field="points[${i}].mass" data-p="${i}" data-k="mass" value="${esc(p.mass ?? "")}" ${dis} aria-label="Вес, кг"></td>
      <td class="num"><input inputmode="decimal" data-field="points[${i}].time" data-p="${i}" data-k="time" value="${esc(p.time ?? "")}" ${dis} aria-label="Поездка, минут"></td>
      <td>${mark}<span class="lastread" data-lastread="${esc(p.id)}">${lastReadText(p.id)}</span></td>
      <td>${d ? "" : `<button class="del" data-del="${i}" title="Убрать контейнер из списка">Убрать</button>`}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="8" class="muted">Список пуст. Нажмите «＋ Добавить контейнер» или загрузите список из файла.</td></tr>`;
  $("#pointsCount").textContent = state.points.length ? `(${state.points.length})` : "";
}

function onFieldChange(e) {
  const t = e.target;
  if (t.tagName !== "INPUT") return;
  let label;
  if (t.dataset.v !== undefined) {
    const v = state.vehicles[+t.dataset.v];
    const old = v[t.dataset.k];
    v[t.dataset.k] = numOrRaw(t.value);
    if (old === v[t.dataset.k]) return;
    label = `${vname(v.id)}: ${t.dataset.k === "mass_limit" ? "сколько увезёт" : "минут на смену"} ${fmt(old)} → ${fmt(v[t.dataset.k])}`;
  } else if (t.dataset.p !== undefined) {
    const p = state.points[+t.dataset.p];
    const k = t.dataset.k;
    const old = p[k];
    p[k] = ["fill", "mass", "time"].includes(k) ? numOrRaw(t.value) : t.value.trim();
    if (old === p[k]) return;
    const names = { id: "код", name: "где стоит", material: "что лежит", fill: "заполнен, %", mass: "вес, кг", time: "поездка, мин" };
    label = `Контейнер ${k === "id" ? fmt(old) : (p.id || "?")}: ${names[k]} ${fmt(old)} → ${fmt(p[k])}`;
    if (k === "fill" || k === "id") renderPoints();
  } else return;
  change(label);
}

function change(label) {
  if ($("#autoRecalc").checked) { recalc(label); return; }
  pending.push(label);
  showPending();
  save();
}
function showPending() {
  const n = $("#pendingNote");
  n.hidden = !pending.length;
  n.innerHTML = pending.length
    ? `<b>Вы изменили данные (${pending.length}). План ещё старый.</b>
       <ul>${pending.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
       <button id="applyPending" class="btn">Обновить план</button>`
    : "";
}

// ------------------------------------------------------------------ расчёт
async function api(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}

function conditionsText(st) {
  const lim = st.vehicles.map((v, i) => `Машина ${i + 1}: ${fmt(v.mass_limit)} кг, ${fmt(v.time_limit)} мин`).join("; ");
  const done = st.done.length ? `; забрано: ${st.done.map((d) => `${d.point} (${vname(d.vehicle)}, ${d.mass} кг, ${d.time} мин)`).join(", ")}` : "";
  const pts = st.points.map((p) => `${p.id} ${fmt(p.fill)}% ${fmt(p.mass)} кг ${fmt(p.time)} мин`).join("; ");
  return `${lim}${done}. Контейнеры: ${pts || "нет"}`;
}
function planText(r) {
  const parts = r.vehicles.map((v) => {
    const ids = [...v.done.map((d) => d.point + " ✓"), ...v.planned.map((p) => p.point)];
    return `${vname(v.id)}: ${ids.join(", ") || "никуда"} (${v.mass_total} кг, ${v.time_total} мин)`;
  });
  return `${parts.join("; ")}. Итого: срочных ${r.fleet.urgent}, ${r.fleet.mass} кг, ${r.fleet.time} мин`;
}

function assignmentOf(r) {
  const m = {};
  if (!r) return m;
  r.vehicles.forEach((v) => v.planned.forEach((p) => { m[p.point] = v.id; }));
  return m;
}
function diffText(prev, next) {
  if (!prev) return null;
  const a = assignmentOf(prev), b = assignmentOf(next);
  const doneNow = new Set(next.vehicles.flatMap((v) => v.done.map((d) => d.point)));
  const added = [], removed = [], moved = [];
  for (const [pid, v] of Object.entries(b)) {
    if (!(pid in a)) added.push(`${pid} (${vname(v)})`);
    else if (a[pid] !== v) moved.push(`${pid}: ${vname(a[pid])} → ${vname(v)}`);
  }
  for (const [pid, v] of Object.entries(a)) if (!(pid in b) && !doneNow.has(pid)) removed.push(`${pid} (${vname(v)})`);
  const parts = [];
  if (added.length) parts.push("добавили " + added.join(", "));
  if (removed.length) parts.push("убрали " + removed.join(", "));
  if (moved.length) parts.push("передали другой машине " + moved.join(", "));
  const f0 = prev.fleet, f1 = next.fleet;
  const changed = f0.urgent !== f1.urgent || f0.mass !== f1.mass || f0.time !== f1.time;
  const tot = changed ? ` Итог: срочных было ${f0.urgent}, стало ${f1.urgent}; вес был ${f0.mass} кг, стал ${f1.mass} кг; время было ${f0.time} мин, стало ${f1.time} мин.` : "";
  if (!parts.length && !changed) return null;
  return (parts.length ? parts.join("; ") + "." : "Состав плана тот же.") + tot;
}

async function recalc(action) {
  if (pending.length && action !== null) action = [...pending, action].filter(Boolean).join("; ");
  document.querySelectorAll("input.bad").forEach((el) => el.classList.remove("bad"));
  $("#status").textContent = "Составляю план…";
  let r;
  try {
    r = await api("/api/plan", { state, mode: "C" });
  } catch (e) {
    $("#status").textContent = "Нет связи с программой расчёта. Запустите: python greentech/server.py";
    return;
  }
  pending = [];
  showPending();
  if (!r.ok) {
    const box = $("#errors");
    box.hidden = false;
    $("#dataBox").open = true;
    box.innerHTML = `<b>⚠ Исправьте ${r.errors.length === 1 ? "ошибку" : "ошибки"} — пока не исправлено, план не меняется:</b><ul>` +
      r.errors.map((e) => `<li><a href="#" data-focus="${esc(e.field)}">${esc(e.message)}</a></li>`).join("") + "</ul>";
    r.errors.forEach((e) => { const el = document.querySelector(`[data-field="${e.field}"]`); if (el) el.classList.add("bad"); });
    $("#staleNote").hidden = !lastResult;
    $("#status").textContent = "";
    if (action) addLog(action, "Ошибка в данных, план не изменён: " + r.errors.map((e) => e.message).join("; "), { err: true });
    save();
    return;
  }
  $("#errors").hidden = true;
  $("#staleNote").hidden = true;
  const diff = diffText(lastResult, r);
  r.calculated_at = new Date().toLocaleString("ru-RU");
  r.diff = action ? diff : (lastResult && lastResult.diff);
  lastResult = r;
  renderResult(r);
  $("#status").textContent = `План обновлён в ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}.`;
  if (action) addLog(action, planText(r), { cond: conditionsText(state), diff, snapshot: JSON.parse(JSON.stringify(state)) });
  save();
}

// ------------------------------------------------------------------ шаг 3: план
function meter(label, done, total, limit, unit, over) {
  const pctD = limit > 0 ? Math.min(100, (done / limit) * 100) : (done > 0 ? 100 : 0);
  const pctP = limit > 0 ? Math.max(0, Math.min(100 - pctD, ((total - done) / limit) * 100)) : 0;
  return `<div class="meter">
    <div class="row"><span>${label}</span><span><b>${total}</b> из ${limit} ${unit}</span></div>
    <div class="bar ${over ? "over" : ""}" role="img" aria-label="${label}: ${total} из ${limit} ${unit}"><i class="d" style="width:${pctD}%"></i><i class="p" style="width:${pctP}%"></i></div>
  </div>`;
}

function stopItem(x, n, vid) {
  return `<li class="${x.done ? "isdone" : ""}" data-pid="${esc(x.point)}">
    <span class="n">${x.done ? "✓" : n}</span>
    <div class="what">
      <div class="name">${esc(pname(x))} ${x.urgent ? '<span class="badge urgent">⚠ СРОЧНО</span>' : ""}</div>
      <div class="meta">${x.material ? esc(x.material) + " · " : ""}заполнен на ${x.fill}% · ${x.mass} кг · ${x.time} мин${x.done ? " · <b>уже забрали</b>" : ""}</div>
    </div>
    ${x.done ? `<button class="btn ghost small" data-undo="${esc(x.point)}" title="Если отметили по ошибке">Отменить отметку</button>`
             : `<button class="btn done" data-done="${esc(x.point)}" data-veh="${esc(vid)}">✓ Забрали</button>`}
  </li>`;
}

function plainReason(x, r) {
  const v = vname(x.vehicle);
  if (x.limits && x.limits.length && x.mass_over === undefined) return `${v} уже перегружена — к ней больше ничего добавлять нельзя.`;
  const need = [];
  if (x.mass_over > 0) need.push(`${x.mass_over} кг`);
  if (x.time_over > 0) need.push(`${x.time_over} мин`);
  if (!need.length) return `${v}: место есть, но выбран более выгодный вариант.`;
  const veh = (r || lastResult) && (r || lastResult).vehicles.find((y) => y.id === x.vehicle);
  let tail = "";
  if (x.fits_empty === false) {
    tail = veh && veh.done.length
      ? " — машина уже занята забранными контейнерами, места для него не осталось"
      : " — слишком тяжёлый или далёкий для этой машины даже в одиночку";
  }
  return `${v}: не хватает ${need.join(" и ")}${tail}.`;
}

const kmText = (m) => (m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace(".", ",")} км`);

// короткий совет помощника: что делаем сегодня и что оставить на завтра
function assistantHtml(r) {
  const c = r.conditions;
  const doneIds = new Set(c.done.map((d) => d.point));
  const allUrgent = c.points.filter((p) => p.fill >= 85 && !doneIds.has(p.id)).length;
  const takeUrgent = r.vehicles.reduce((s, v) => s + v.planned.filter((p) => p.urgent).length, 0);
  const missedUrgent = r.postponed.filter((p) => p.urgent);
  const newMass = r.vehicles.reduce((s, v) => s + v.planned.reduce((a, p) => a + p.mass, 0), 0);
  const parts = [];
  if (r.empty) parts.push("Новых поездок нет.");
  else if (!allUrgent) parts.push(`Срочных нет — забираем самые выгодные контейнеры: <b>${Math.round(newMass * 100) / 100} кг</b>.`);
  else if (!missedUrgent.length) parts.push(`Забираем <b>все ${allUrgent} срочных</b> и всего <b>${Math.round(newMass * 100) / 100} кг</b>.`);
  else parts.push(`Срочных забираем <b>${takeUrgent} из ${allUrgent}</b>, всего <b>${Math.round(newMass * 100) / 100} кг</b>.`);
  r.vehicles.forEach((v, i) => {
    const ro = v.route;
    if (!ro || !ro.order.length) return;
    const dist = ro.geo ? ` · путь ≈ ${kmText(ro.length_m)}, ~${ro.drive_min} мин за рулём` : "";
    parts.push(`<span class="vline"><b>Машина ${i + 1}:</b> ${ro.order.length} ${plural(ro.order.length, "остановка", "остановки", "остановок")}, начать с <b>${esc(ro.order[0])}</b>${dist}.</span>`);
  });
  const urgentWhy = missedUrgent.map((p) => `<li><b>${esc(p.point)}</b> (${p.fill}%) не поместился: ${esc(p.reasons.map((x) => plainReason(x, r)).join(" "))}</li>`);
  const tomorrow = [...r.postponed].sort((a, b) => b.fill - a.fill).slice(0, 3);
  return `<div class="ai-badge">🤖 Помощник</div>
    <div class="ai-text">${parts.join(" ")}</div>
    ${urgentWhy.length ? `<ul class="ai-warn">${urgentWhy.join("")}</ul>` : ""}
    ${tomorrow.length ? `<div class="ai-next">Завтра первыми: ${tomorrow.map((p) => `<b>${esc(p.point)}</b> (${p.fill}%)`).join(", ")}${r.postponed.length > 3 ? ` и ещё ${r.postponed.length - 3}` : ""}.</div>` : ""}`;
}

function routeLine(v) {
  const ro = v.route;
  if (!ro || !ro.geo || !ro.legs.length) return "";
  const start = ro.start === "выезд" ? "🏁 выезд" : `📍 ${esc(ro.start)} (машина здесь)`;
  return `<div class="routeline">${start} ${ro.legs.map((l) => `<span class="leg">→ ${kmText(l.m)} →</span> ${l.to === "выезд" ? "🏁 выезд" : `<b>${esc(l.to)}</b>`}`).join(" ")}</div>`;
}

function renderResult(r) {
  $("#summary").innerHTML = assistantHtml(r);
  const mapKey = state && state.map;
  const ml = $("#routeMap");
  ml.hidden = !mapKey;
  if (mapKey) ml.href = `/map?site=${encodeURIComponent(mapKey)}`;

  const diff = $("#diff");
  diff.hidden = !r.diff;
  diff.innerHTML = r.diff ? `<b>Что изменилось:</b> ${esc(r.diff)}` : "";

  const empty = $("#emptyPlan");
  empty.hidden = !r.empty;
  empty.innerHTML = r.empty ? `<h3>Сейчас новых поездок нет</h3><ul>${r.explanation.map((x) => `<li>${esc(prettyVehicles(x))}</li>`).join("")}</ul>` : "";

  $("#vehicleCards").innerHTML = r.vehicles.map((v, i) => {
    const order = v.route ? v.route.order : v.planned.map((p) => p.point);
    const byId = Object.fromEntries(v.planned.map((p) => [p.point, p]));
    const planned = order.map((id) => byId[id]).filter(Boolean);
    let n = 0;
    const why = v.route && v.route.why && v.route.why.length > 0
      ? `<details class="why"><summary>Почему такой порядок</summary><ul>${v.route.why.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "";
    return `<div class="vcard ${v.blocked ? "blocked" : ""}" id="card-${esc(v.id)}">
      <h3>🚛 Машина ${i + 1} <small class="limits">груз ${v.mass_total} из ${v.mass_limit} кг · время ${v.time_total} из ${v.time_limit} мин</small></h3>
      ${v.blocked ? `<div class="warn">⚠ Машина уже везёт больше, чем позволяет новый лимит${v.over_mass > 0 ? ` (лишние ${v.over_mass} кг)` : ""}${v.over_time > 0 ? ` (лишние ${v.over_time} мин)` : ""}. Новые контейнеры ей не назначаются.</div>` : ""}
      ${planned.length ? `${routeLine(v)}<ol class="stops">${planned.map((x) => stopItem(x, ++n, v.id)).join("")}</ol>${why}`
                       : `<div class="vempty">${v.done.length ? "Все её контейнеры забраны — можно возвращаться." : "Этой машине сегодня ехать некуда."}</div>`}
      ${v.done.length ? `<details class="donebox"><summary>Уже забрали: ${v.done.map((d) => esc(d.point) + " ✓").join(", ")}</summary><ol class="stops">${v.done.map((x) => stopItem(x, 0, v.id)).join("")}</ol></details>` : ""}
      <details class="why"><summary>Загрузка машины</summary>
        ${meter("Груз", v.mass_done, v.mass_total, v.mass_limit, "кг", v.over_mass > 0)}
        ${meter("Время", v.time_done, v.time_total, v.time_limit, "мин", v.over_time > 0)}
        <div class="free">Останется свободно: <b class="remMass">${v.rem_mass} кг</b> и <b class="remTime">${v.rem_time} мин</b></div>
      </details>
    </div>`;
  }).join("");

  $("#leftBox").innerHTML = r.postponed.length ? `<details class="left">
      <summary>Не поместились сегодня (${r.postponed.length}) — почему</summary>
      ${r.postponed.map((p) => `<div class="lp ${p.urgent ? "urg" : ""}" data-pid="${esc(p.point)}">
        <div class="name">${esc(pname(p))} ${p.urgent ? '<span class="badge urgent">⚠ СРОЧНО</span>' : ""}</div>
        <div class="muted">${p.material ? esc(p.material) + " · " : ""}заполнен на ${p.fill}% · ${p.mass} кг · ${p.time} мин</div>
        <ul>${p.reasons.map((x) => `<li>${esc(plainReason(x, r))}</li>`).join("")}</ul>
      </div>`).join("")}
    </details>` : "";

  $("#explanation").innerHTML = r.explanation.map((x) => `<li>${esc(x)}</li>`).join("");
  $("#formulas").innerHTML = `
    <div><b>Вес:</b> ${esc(r.fleet.mass_formula)}</div>
    <div><b>Время:</b> ${esc(r.fleet.time_formula)}</div>
    <div><b>Срочные:</b> ${esc(r.fleet.urgent_ids.join(", ") || "нет")}</div>
    ${r.vehicles.map((v, i) => `<div><b>Машина ${i + 1}:</b> ${esc(v.mass_formula)}; ${esc(v.time_formula)}</div>`).join("")}
    ${r.postponed.map((p) => `<div><b>${esc(p.point)}:</b> ${esc(p.reasons.map((x) => x.text).join(" | "))}</div>`).join("")}`;
  renderConditions(r);
  r.vehicles.forEach((v) => {
    const el = document.querySelector(`[data-vused="${CSS.escape(v.id)}"]`);
    if (el) el.textContent = `По плану: ${v.mass_total} кг и ${v.time_total} мин`;
  });
}

function prettyVehicles(text) {
  // «М1: …» -> «Машина 1: …» в пояснениях расчёта
  if (!state) return text;
  return state.vehicles.reduce((t, v, i) => t.split(`${v.id}:`).join(`Машина ${i + 1}:`), text);
}

function renderConditions(r) {
  const c = r.conditions;
  const doneSet = new Map(c.done.map((d) => [d.point, d]));
  const asg = assignmentOf(r);
  const f = (x) => Math.round(x * 1e6) / 1e6;
  $("#conditions").innerHTML = `
    <div class="muted">Рассчитано: ${esc(r.calculated_at || "")} · режим ${esc(r.mode)} (${esc(r.mode_title)}) · ${r.runtime_ms} мс</div>
    <table class="cond"><thead><tr><th>Машина</th><th>Код</th><th>Увезёт, кг</th><th>Минут</th><th>Забрано до расчёта</th></tr></thead>
    <tbody>${c.vehicles.map((v, i) => {
      const dd = c.done.filter((d) => d.vehicle === v.id);
      return `<tr><td>Машина ${i + 1}</td><td>${esc(v.id)}</td><td>${f(v.mass_limit)}</td><td>${f(v.time_limit)}</td>
        <td>${dd.length ? esc(dd.map((d) => `${d.point} (${f(d.mass)} кг, ${f(d.time)} мин)`).join(", ")) : "—"}</td></tr>`;
    }).join("")}</tbody></table>
    <table class="cond"><thead><tr><th>Код</th><th>Где стоит</th><th>Что лежит</th><th>Заполнен, %</th><th>кг</th><th>мин</th><th>Итог</th></tr></thead>
    <tbody>${c.points.map((p) => `<tr data-pid="${esc(p.id)}"><td><b>${esc(p.id)}</b></td><td>${esc(p.name)}</td><td>${esc(p.material)}</td>
      <td>${f(p.fill)}</td><td>${f(p.mass)}</td><td>${f(p.time)}</td>
      <td>${doneSet.has(p.id) ? "забран, " + esc(vname(doneSet.get(p.id).vehicle)) : (asg[p.id] ? "в плане, " + esc(vname(asg[p.id])) : "не поместился")}</td></tr>`).join("")}</tbody></table>`;
}

// ------------------------------------------------------------------ история
function addLog(action, result, extra = {}) {
  log.push({ ts: new Date().toLocaleTimeString("ru-RU"), action, result, cond: extra.cond || "", diff: extra.diff || "",
             err: !!extra.err, snapshot: extra.snapshot || null });
  if (log.length > 200) log = log.slice(-200);
  renderLog();
}
function renderLog() {
  $("#log").innerHTML = log.map((e, i) => ({ e, i })).reverse().map(({ e, i }) => `
    <li><b>${esc(e.ts)}</b> ${esc(e.action)}
      ${e.snapshot ? `<button class="linkbtn" data-restore="${i}" title="Вернуть список и лимиты этого момента">вернуть эти данные</button>` : ""}<br>
      <span class="${e.err ? "err" : ""}">${esc(e.result)}</span>
      ${e.diff ? `<br><span class="cond">Что изменилось: ${esc(e.diff)}</span>` : ""}
      ${e.cond ? `<br><span class="cond">Условия: ${esc(e.cond)}</span>` : ""}</li>`).join("") || '<li class="muted">Пока пусто.</li>';
}

// ------------------------------------------------------------------ действия
function markDone(pid, vid) {
  const p = state.points.find((x) => x.id === pid);
  if (!p || doneOf(pid)) return;
  if (typeof p.mass !== "number" || typeof p.time !== "number" || typeof p.fill !== "number") {
    toast(`У контейнера ${pid} ошибка в числах — сначала исправьте её.`);
    return;
  }
  state.done.push({ point: pid, vehicle: vid, mass: p.mass, time: p.time, fill: p.fill });
  renderPoints();
  toast(`Отмечено: ${vname(vid)} забрала контейнер ${pid}`);
  recalc(`${vname(vid)} забрала контейнер ${pid} (${p.mass} кг, ${p.time} мин)`);
}
function undoDone(pid) {
  const d = doneOf(pid);
  if (!d || !confirm(`Отменить отметку «забрали» у контейнера ${pid}?\nОн снова попадёт в план.`)) return;
  state.done = state.done.filter((x) => x.point !== pid);
  renderPoints();
  toast(`Отметка у контейнера ${pid} снята`);
  recalc(`Снята отметка «забрали» у контейнера ${pid} (${vname(d.vehicle)})`);
}
function setFleet(n) {
  if (n === state.vehicles.length) return;
  if (n === 1) {
    const v2 = state.vehicles[1];
    if (state.done.some((d) => d.vehicle === v2.id)) {
      toast("Машина 2 уже забирала контейнеры — сначала отмените эти отметки.");
      return;
    }
    Object.assign(spareVehicle, v2);
    state.vehicles = [state.vehicles[0]];
  } else {
    const v = { ...spareVehicle };
    if (v.id === state.vehicles[0].id) v.id = state.vehicles[0].id + "-2";
    state.vehicles.push(v);
  }
  renderVehicles();
  change(n === 1 ? "Выезжает одна машина" : "Выезжают две машины");
}
function nextId() {
  const ids = new Set(state.points.map((p) => String(p.id).toLowerCase()));
  for (let c = 65; c < 91; c++) { const s = String.fromCharCode(c); if (!ids.has(s.toLowerCase())) return s; }
  let i = 1; while (ids.has("p" + i)) i++; return "P" + i;
}
function deletePoint(i) {
  const p = state.points[i];
  if (!confirm(`Убрать контейнер ${p.id || "(без кода)"} из списка?`)) return;
  state.points.splice(i, 1);
  renderPoints();
  change(`Убран контейнер ${p.id}`);
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
function exportShift() {
  download(`smena-${stamp()}.json`, JSON.stringify({ title: "Смена " + new Date().toLocaleString("ru-RU"), ...state }, null, 2), "application/json");
}
function exportPlanJson() { if (lastResult) download(`plan-${stamp()}.json`, JSON.stringify(lastResult, null, 2), "application/json"); }
function exportPlanCsv() {
  const r = lastResult;
  if (!r) return;
  const q = (x) => { const s = String(x ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [["# Рассчитано", r.calculated_at || ""], ["# Режим", r.mode_title]];
  r.conditions.vehicles.forEach((v, i) => rows.push([`# Машина ${i + 1} (${v.id})`, `${v.mass_limit} кг`, `${v.time_limit} мин`]));
  rows.push(["# Итог", `срочных ${r.fleet.urgent}`, `${r.fleet.mass} кг`, `${r.fleet.time} мин`]);
  rows.push(["статус", "машина", "код", "где стоит", "что лежит", "заполнен_%", "вес_кг", "поездка_мин", "срочный", "причина"]);
  r.vehicles.forEach((v, i) => {
    v.done.forEach((x) => rows.push(["забран", `Машина ${i + 1}`, x.point, x.name, x.material, x.fill, x.mass, x.time, x.urgent ? "да" : "нет", ""]));
    v.planned.forEach((x) => rows.push(["в плане", `Машина ${i + 1}`, x.point, x.name, x.material, x.fill, x.mass, x.time, x.urgent ? "да" : "нет", ""]));
  });
  r.postponed.forEach((p) => rows.push(["не поместился", "", p.point, p.name, p.material, p.fill, p.mass, p.time, p.urgent ? "да" : "нет",
    p.reasons.map((x) => plainReason(x, r)).join(" ")]));
  download(`plan-${stamp()}.csv`, "﻿" + rows.map((x) => x.map(q).join(";")).join("\r\n"), "text/csv");
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 2_000_000) { toast("Файл слишком большой (больше 2 МБ)."); return; }
  const text = await file.text();
  const r = await api("/api/import", { text, filename: file.name });
  if (!r.ok) {
    const box = $("#errors");
    box.hidden = false;
    box.innerHTML = `<b>⚠ Файл «${esc(file.name)}» не подошёл. Список не изменён.</b><ul>${r.errors.map((e) => `<li>${esc(e.message)}</li>`).join("")}</ul>`;
    addLog(`Загрузка файла ${file.name}`, "Не подошёл: " + r.errors.map((e) => e.message).join("; "), { err: true });
    save();
    return;
  }
  if (state.done.length && !r.done && !confirm("Новый список из файла снимет отметки «забрали». Продолжить?")) return;
  state = { points: r.points, vehicles: r.vehicles && r.vehicles.length ? r.vehicles.slice(0, 2) : state.vehicles, done: r.done || [] };
  presetKey = null;
  $("#preset").value = "";
  renderVehicles();
  renderPoints();
  $("#compare").textContent = COMPARE_HINT;
  pending = [];
  toast(`Загружено из файла: ${conts(r.points.length)}`);
  const warn = r.warnings && r.warnings.length ? ` Предупреждения: ${r.warnings.join("; ")}` : "";
  await recalc(`Загружен файл ${file.name}: ${conts(r.points.length)}${r.vehicles ? ", лимиты машин из файла" : ""}.${warn}`);
}

async function compare() {
  $("#compare").textContent = "Считаю…";
  const r = await api("/api/compare", { state });
  if (!r.ok) { $("#compare").textContent = "Сначала исправьте ошибки в данных."; return; }
  const ref = r.reference;
  const asgText = (asg) => Object.entries(asg).map(([v, ids]) => `${vname(v)}: ${ids.join("+") || "—"}`).join("; ");
  const rows = ["A", "B", "C"].map((m) => {
    const x = r.modes[m];
    let verdict = "—", ok = false;
    if (ref) {
      ok = x.fleet.urgent === ref.urgent && x.fleet.mass === ref.mass && x.fleet.time === ref.time;
      const du = x.fleet.urgent - ref.urgent, dm = Math.round((x.fleet.mass - ref.mass) * 1e6) / 1e6, dt = Math.round((x.fleet.time - ref.time) * 1e6) / 1e6;
      verdict = ok ? "лучший вариант" : `срочных ${du}, вес ${dm} кг, время ${dt > 0 ? "+" : ""}${dt} мин`;
    }
    return `<tr><td>${esc(x.title)}</td><td>${esc(asgText(x.assignment))}</td><td>${x.fleet.urgent}</td><td>${x.fleet.mass}</td><td>${x.fleet.time}</td><td class="${ok ? "ok" : "lose"}">${esc(verdict)}</td></tr>`;
  }).join("");
  const refRow = ref ? `<tr><td>Полный перебор (${ref.checked} вариантов)</td><td>${esc(asgText(ref.assignment))}</td><td>${ref.urgent}</td><td>${ref.mass}</td><td>${ref.time}</td><td></td></tr>`
    : `<tr><td colspan="6" class="muted">Перебор пропущен: больше 10 свободных контейнеров.</td></tr>`;
  $("#compare").innerHTML = `<table class="cmp"><thead><tr><th>Способ</th><th>Назначение</th><th>Срочн.</th><th>кг</th><th>мин</th><th>По сравнению с перебором</th></tr></thead><tbody>${rows}${refRow}</tbody></table>`;
}

// ------------------------------------------------------------------ показания с мест (QR и датчики)
const hhmm = (ts) => new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
function ago(ts) {
  const min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} ч назад` : `${Math.round(h / 24)} дн. назад`;
}
function srcText(r) {
  return r.source === "sensor" ? `📡 датчик ${r.sensor_id || ""}`.trim() : `📱 по QR${r.by ? ` (${r.by})` : ""}`;
}
function lastReadText(pid) {
  const r = readingsLatest[pid];
  return r ? `${r.source === "sensor" ? "📡" : "📱"} ${r.fill}% · ${hhmm(r.ts)}` : "";
}
function updateLastReads() {
  document.querySelectorAll("[data-lastread]").forEach((el) => { el.textContent = lastReadText(el.dataset.lastread); });
}

// что из пришедшего ещё ждёт решения диспетчера
function incomingItems() {
  const items = [], unknown = [];
  for (const r of Object.values(readingsLatest)) {
    if (handledReadings.has(r.id)) continue;
    const p = state.points.find((x) => x.id === r.point);
    if (!p) { unknown.push(r); continue; }
    if (doneOf(p.id) || p.fill === r.fill) { handledReadings.add(r.id); continue; } // забран или без изменений
    items.push({ r, p });
  }
  items.sort((a, b) => b.r.fill - a.r.fill);
  return { items, unknown };
}

function renderIncoming() {
  const { items, unknown } = incomingItems();
  const box = $("#incoming");
  box.hidden = !items.length && !unknown.length;
  if (box.hidden) { box.innerHTML = ""; return; }
  const row = ({ r, p }) => {
    const becomesUrgent = r.fill >= 85 && !(typeof p.fill === "number" && p.fill >= 85);
    return `<div class="inc">
      <div class="what">
        <div class="big">${esc(pname(p))}: было ${fmt(p.fill)}% <span class="arrow">→</span> пришло ${r.fill}%
          ${becomesUrgent ? '<span class="badge urgent">⚠ стал СРОЧНЫМ</span>' : ""}</div>
        <div class="src">${esc(srcText(r))}, ${hhmm(r.ts)} (${ago(r.ts)})</div>
      </div>
      <span class="btnrow" style="margin:0">
        <button class="btn" data-accept="${r.id}">Принять</button>
        <button class="btn ghost small" data-dismiss="${r.id}">Не принимать</button>
      </span>
    </div>`;
  };
  box.innerHTML = `<h3>📥 Новые показания с мест (${items.length + unknown.length})</h3>
    ${items.map(row).join("")}
    ${unknown.map((r) => `<div class="inc"><div class="what"><div class="big">Контейнер «${esc(r.point)}» — ${r.fill}%</div>
      <div class="src">${esc(srcText(r))}, ${hhmm(r.ts)}. Такого кода нет в списке — проверьте код на наклейке.</div></div>
      <button class="btn ghost small" data-dismiss="${r.id}">Скрыть</button></div>`).join("")}
    ${items.length > 1 ? `<div class="btnrow"><button class="btn" id="acceptAll">Принять все (${items.length})</button></div>` : ""}`;
}

function applyReadings(list) {
  if (!list.length) return;
  const labels = list.map(({ r, p }) => {
    const old = p.fill;
    p.fill = r.fill;
    handledReadings.add(r.id);
    return `${p.id}: ${fmt(old)}% → ${r.fill}% (${srcText(r)}, ${hhmm(r.ts)})`;
  });
  renderPoints();
  renderIncoming();
  toast(list.length === 1 ? `Показание принято: ${labels[0]}` : `Принято показаний: ${list.length}`);
  change(`Приняты показания с мест — ${labels.join("; ")}`);
}

async function pollReadings() {
  let d;
  try { d = await (await fetch(`/api/readings?after=${lastReadingId}`)).json(); } catch (e) { return; }
  if (!d.ok) return;
  if (d.next_id !== undefined && (d.next_id <= lastReadingId || [...handledReadings].some((id) => id >= d.next_id))) {
    // журнал на сервере начат заново (файл удалён) — старые номера больше ничего не значат
    lastReadingId = 0; readingsFeed = []; handledReadings = new Set(); save();
    return pollReadings();
  }
  readingsLatest = d.latest || {};
  if (d.readings.length) {
    readingsFeed = readingsFeed.concat(d.readings).slice(-200);
    lastReadingId = d.readings[d.readings.length - 1].id;
  }
  updateLastReads();
  if ($("#autoAccept").checked) applyReadings(incomingItems().items);
  renderIncoming();
  renderReadingsLog();
}

function renderReadingsLog() {
  const rows = readingsFeed.slice(-50).reverse();
  $("#readingsLog").innerHTML = rows.length
    ? `<table class="cond"><thead><tr><th>Время</th><th>Контейнер</th><th>Заполнен</th><th>Источник</th><th>Подробности</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(new Date(r.ts).toLocaleString("ru-RU"))}</td><td><b>${esc(r.point)}</b></td><td>${r.fill}%</td><td>${esc(srcText(r))}</td>
        <td>${r.distance_cm !== undefined ? `до мусора ${r.distance_cm} см из ${r.depth_cm} см` : (r.level ? esc(r.level) : "")}${handledReadings.has(r.id) ? " · обработано" : ""}</td></tr>`).join("")}</tbody></table>`
    : '<p class="muted">Показаний пока нет. Отсканируйте QR-код контейнера телефоном или запустите имитатор датчика.</p>';
}

function renderSensorHelp() {
  const base = serverInfo ? serverInfo.phone_base : location.origin;
  $("#sensorHelp").innerHTML = `
    ${serverInfo && !serverInfo.open_to_lan ? '<p class="warn">Сейчас программа принимает подключения только с этого компьютера. Чтобы телефоны и датчики в той же сети Wi-Fi могли присылать показания, запустите: <b>python greentech/server.py --host 0.0.0.0</b></p>' : ""}
    <p><b>Отметка по QR:</b> кнопка «🖨 QR-коды для контейнеров» в разделе «Данные смены» — распечатайте лист и приклейте коды на контейнеры.</p>
    <p><b>Простой датчик</b> (ультразвуковой дальномер под крышкой) присылает расстояние до мусора; заполнение = (глубина − расстояние) / глубина × 100.</p>
    <code class="block">POST ${esc(base)}/api/sensor
{"sensor_id": "S-01", "point": "C", "distance_cm": 15, "depth_cm": 120}${serverInfo && serverInfo.sensor_key_required ? "\nЗаголовок X-Sensor-Key: <ключ>" : ""}</code>
    <p>Имитатор датчика для демонстрации: <code>python tools/sensor_sim.py --point C --depth 120 --distance 15</code></p>`;
}

function highlight(pid, on) {
  document.querySelectorAll(`[data-row-pid="${CSS.escape(pid)}"], [data-pid="${CSS.escape(pid)}"]`).forEach((el) => el.classList.toggle("hl", on));
}

// ------------------------------------------------------------------ старт
function loadState(st, title) {
  state = JSON.parse(JSON.stringify(st));
  state.done = state.done || [];
  pending = [];
  lastResult = null; // другая смена — сравнивать «что изменилось» не с чем
  renderVehicles();
  renderPoints();
  $("#compare").textContent = COMPARE_HINT;
  recalc(`Открыта смена: ${title}`);
}

function setHelp(show) {
  $("#help").hidden = !show;
  if (!show) { helpSeen = true; save(); }
}

async function init() {
  presets = await (await fetch("/api/presets")).json();
  $("#preset").innerHTML = `<option value="" disabled>— выберите смену —</option>` +
    presets.map((p) => `<option value="${esc(p.key)}">${esc(p.title)}</option>`).join("");
  document.addEventListener("change", (e) => { if (e.target.closest("#pointsBody, #vehiclesForm")) onFieldChange(e); });
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.closest("#pointsBody, #vehiclesForm")) e.target.blur(); });
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-focus]");
    if (a) { e.preventDefault(); const el = document.querySelector(`[data-field="${a.dataset.focus}"]`); if (el) { el.focus(); el.select && el.select(); } return; }
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.done) markDone(t.dataset.done, t.dataset.veh);
    else if (t.dataset.undo) undoDone(t.dataset.undo);
    else if (t.dataset.del !== undefined) deletePoint(+t.dataset.del);
    else if (t.dataset.accept) applyReadings(incomingItems().items.filter((x) => x.r.id === +t.dataset.accept));
    else if (t.dataset.dismiss) {
      const r = Object.values(readingsLatest).find((x) => x.id === +t.dataset.dismiss);
      handledReadings.add(+t.dataset.dismiss);
      renderIncoming(); renderReadingsLog(); save();
      if (r) addLog(`Не принято показание: ${r.point} ${r.fill}% (${srcText(r)}, ${hhmm(r.ts)})`, "Таблица не изменена");
    } else if (t.id === "acceptAll") applyReadings(incomingItems().items);
    else if (t.dataset.restore !== undefined) {
      const e2 = log[+t.dataset.restore];
      if (!confirm(`Вернуть список и лимиты на ${e2.ts}?`)) return;
      state = JSON.parse(JSON.stringify(e2.snapshot));
      pending = [];
      renderVehicles(); renderPoints();
      recalc(`Возвращены данные на ${e2.ts}`);
    } else if (t.id === "applyPending") recalc("");
  });
  document.addEventListener("mouseover", (e) => { const el = e.target.closest("[data-pid]"); if (el) highlight(el.dataset.pid, true); });
  document.addEventListener("mouseout", (e) => { const el = e.target.closest("[data-pid]"); if (el) highlight(el.dataset.pid, false); });
  $("#fleet1").onclick = () => setFleet(1);
  $("#fleet2").onclick = () => setFleet(2);
  $("#addPoint").onclick = () => {
    const id = nextId();
    state.points.push({ id, name: "", material: "", fill: 50, mass: 10, time: 10 });
    renderPoints();
    const el = $("#pointsBody").lastElementChild.querySelector('[data-k="name"]');
    if (el) el.focus();
    change(`Добавлен контейнер ${id} (50 %, 10 кг, 10 мин) — впишите свои значения`);
  };
  $("#recalc").onclick = () => recalc(pending.length ? "" : "Нажата кнопка «Пересчитать маршрут»");
  $("#autoRecalc").onchange = () => { save(); if ($("#autoRecalc").checked && pending.length) recalc(""); };
  $("#compareBtn").onclick = compare;
  $("#clearLog").onclick = () => { if (confirm("Очистить историю действий?")) { log = []; renderLog(); save(); } };
  $("#loadPreset").onclick = () => {
    const p = presets.find((x) => x.key === $("#preset").value);
    if (!p) return;
    if (state && state.done.length && !confirm("Открыть другую смену? Отметки «забрали» будут сняты.")) return;
    presetKey = p.key;
    loadState(p.state, p.title);
  };
  $("#importBtn").onclick = () => $("#importFile").click();
  $("#importFile").onchange = (e) => { importFile(e.target.files[0]); e.target.value = ""; };
  $("#exportShift").onclick = exportShift;
  $("#exportPlanJson").onclick = exportPlanJson;
  $("#exportPlanCsv").onclick = exportPlanCsv;
  $("#helpBtn").onclick = () => setHelp($("#help").hidden);
  $("#helpClose").onclick = () => setHelp(false);
  $("#compare").textContent = COMPARE_HINT;
  $("#autoAccept").onchange = () => { save(); if ($("#autoAccept").checked) applyReadings(incomingItems().items); };
  $("#clearReadings").onclick = async () => {
    if (!confirm("Удалить весь журнал показаний с QR и датчиков? Таблица контейнеров не изменится.")) return;
    await api("/api/readings/clear", {});
    readingsFeed = []; readingsLatest = {}; lastReadingId = 0; handledReadings = new Set();
    renderIncoming(); renderReadingsLog(); updateLastReads(); save();
  };

  if (restore()) {
    renderVehicles(); renderPoints(); renderLog(); showPending();
    $("#preset").value = presetKey && presets.some((p) => p.key === presetKey) ? presetKey : "";
    if (lastResult) renderResult(lastResult);
    if (!pending.length) recalc(null);
  } else {
    const p = presets.find((x) => x.key === "shift_two_vehicles.json") || presets[0];
    presetKey = p.key;
    $("#preset").value = p.key;
    loadState(p.state, p.title);
    renderLog();
  }
  // переход с карты: /?open=shift_kbtu.json — открыть смену этого вуза
  const openKey = new URLSearchParams(location.search).get("open");
  if (openKey) {
    history.replaceState(null, "", location.pathname);
    const p = presets.find((x) => x.key === openKey);
    if (p && presetKey !== p.key &&
        (!state.done.length || confirm(`Открыть смену «${p.title}»? Отметки «забрали» текущей смены будут сняты.`))) {
      presetKey = p.key;
      $("#preset").value = p.key;
      loadState(p.state, p.title);
    }
  }
  $("#help").hidden = helpSeen;
  try { serverInfo = await (await fetch("/api/info")).json(); } catch (e) { serverInfo = null; }
  renderSensorHelp();
  await pollReadings();
  setInterval(pollReadings, 5000);
}
init();
