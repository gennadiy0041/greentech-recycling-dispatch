"""Планировщик вывоза вторсырья (IT Fest 2026, GreenTech).

Модель (стр. 11–14 задания):
  * у каждой точки — время отдельного заезда с возвратом на базу; времена складываются;
  * партию забирают целиком, одна точка — одной машиной и только один раз;
  * срочная точка — заполнение >= 85 %;
  * цель: max срочных точек -> max массы -> min суммарного времени;
    при полном совпадении — список ID, первый по алфавиту (по машинам, начиная с М1).

Порядок «по алфавиту» для ID — естественный: без учёта регистра, числа внутри ID сравниваются
как числа (P2 раньше P10). Для ID из одной буквы (A, B, C, D) это обычный алфавит.

Состояние смены (dict, его же принимает API):
  points:   [{id, name, material, fill, mass, time}]
  vehicles: [{id, mass_limit, time_limit}]           # 1 или 2 машины, порядок = номер машины
  done:     [{point, vehicle, mass, time, fill}]     # выполненные заезды (снимок фактических значений)

Режимы:
  C — совместная точная оптимизация (рабочий режим диспетчерской);
  B — раздельно: сначала лучший рейс последней машины (М2), затем М1 по остатку;
  A — базовый: точки по порядку ID, точка уходит первой машине, которой хватает обоих лимитов.
"""
from __future__ import annotations

import math
import re
import time as _time

from route import route_for

URGENT_FILL = 85
EPS = 1e-9
MAX_FREE_POINTS = 16  # точный режим C: n * 2^n операций
MAX_ID_LEN = 20


def is_urgent(fill) -> bool:
    return fill >= URGENT_FILL - EPS


def id_key(pid: str):
    """Естественный алфавитный ключ ID: без регистра, числа как числа."""
    parts = re.split(r"(\d+)", str(pid))
    natural = tuple((0, int(p), "") if p.isdigit() else (1, 0, p.casefold()) for p in parts if p != "")
    return (natural, str(pid))


def _num(x):
    """Число для вывода: 30.0 -> 30, 0.1+0.2 -> 0.3."""
    x = round(float(x), 6)
    return int(x) if x == int(x) else x


# ----------------------------------------------------------------------------- проверка ввода

def _is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _num_error(v, label, name, *, positive=False, lo=None, hi=None, unit=""):
    if v is None or (isinstance(v, str) and not v.strip()):
        return f"{label}: не заполнено поле «{name}»"
    if not _is_number(v):
        return f"{label}: в поле «{name}» не число («{v}») — впишите число"
    if positive and v <= 0:
        return f"{label}: в поле «{name}» должно быть больше 0 (сейчас {_num(v)})"
    if lo is not None and hi is not None and not (lo <= v <= hi):
        return f"{label}: в поле «{name}» должно быть от {lo} до {hi} (сейчас {_num(v)})"
    if lo is not None and hi is None and v < lo:
        return f"{label}: в поле «{name}» не может быть меньше {lo} (сейчас {_num(v)})"
    return None


def validate(state: dict) -> list[dict]:
    """Список ошибок вида {field, message}; field указывает, что исправить."""
    errors: list[dict] = []
    if not isinstance(state, dict):
        return [{"field": "body", "message": "Нет данных смены"}]
    points = state.get("points")
    vehicles = state.get("vehicles")
    done = state.get("done", []) or []
    if not isinstance(points, list):
        return [{"field": "points", "message": "Нет списка точек"}]
    if not isinstance(vehicles, list) or not (1 <= len(vehicles) <= 2):
        return [{"field": "vehicles", "message": "Нужна одна или две машины"}]

    seen = {}
    point_ids = set()
    for i, p in enumerate(points):
        if not isinstance(p, dict):
            errors.append({"field": f"points[{i}]", "message": f"Строка {i + 1}: некорректная запись"})
            continue
        pid = str(p.get("id", "") if p.get("id") is not None else "").strip()
        f = f"points[{i}]"
        if not pid:
            errors.append({"field": f + ".id", "message": f"Строка {i + 1}: не указан код контейнера"})
        elif len(pid) > MAX_ID_LEN:
            errors.append({"field": f + ".id", "message": f"Строка {i + 1}: код длиннее {MAX_ID_LEN} символов"})
        elif pid.casefold() in seen:
            j, orig = seen[pid.casefold()]
            same = "" if orig == pid else f" (совпадает с «{orig}» — регистр букв не важен)"
            errors.append({"field": f + ".id",
                           "message": f"Код «{pid}» повторяется{same}: строки {j + 1} и {i + 1}. У каждого контейнера свой код"})
        else:
            seen[pid.casefold()] = (i, pid)
            point_ids.add(pid)
        label = f"Контейнер {pid}" if pid else f"Строка {i + 1}"
        for key, msg in (
            ("fill", _num_error(p.get("fill"), label, "заполнен, %", lo=0, hi=100)),
            ("mass", _num_error(p.get("mass"), label, "вес, кг", positive=True)),
            ("time", _num_error(p.get("time"), label, "поездка, мин", positive=True)),
        ):
            if msg:
                errors.append({"field": f"{f}.{key}", "message": msg})

    vids = set()
    for j, v in enumerate(vehicles):
        vid = str(v.get("id", "")).strip()
        f = f"vehicles[{j}]"
        if not vid or vid in vids:
            errors.append({"field": f + ".id", "message": f"Машина {j + 1}: пустой или повторный ID"})
        vids.add(vid)
        for key, name in (("mass_limit", "сколько может увезти, кг"), ("time_limit", "сколько минут на смену")):
            msg = _num_error(v.get(key), f"Машина {j + 1}", name, lo=0)
            if msg:
                errors.append({"field": f"{f}.{key}", "message": msg})

    done_pts = set()
    for k, d in enumerate(done):
        f = f"done[{k}]"
        pid = d.get("point")
        if pid in done_pts:
            errors.append({"field": f, "message": f"Точка {pid} отмечена выполненной дважды"})
        done_pts.add(pid)
        if pid not in point_ids:
            errors.append({"field": f, "message": f"Выполненный заезд {pid}: такой точки нет в смене"})
        if d.get("vehicle") not in vids:
            errors.append({"field": f, "message": f"Выполненный заезд {pid}: машины {d.get('vehicle')} нет в смене"})
        for key in ("mass", "time"):
            if not _is_number(d.get(key)) or d.get(key) <= 0:
                errors.append({"field": f, "message": f"Выполненный заезд {pid}: некорректное поле {key}"})
    free = [p for p in points if isinstance(p, dict) and str(p.get("id", "")).strip() not in done_pts]
    if len(free) > MAX_FREE_POINTS:
        errors.append({"field": "points",
                       "message": f"Слишком много свободных точек ({len(free)}), максимум {MAX_FREE_POINTS}"})
    return errors


def normalize(state: dict) -> dict:
    pts = [{
        "id": str(p["id"]).strip(), "name": str(p.get("name", "") or ""), "material": str(p.get("material", "") or ""),
        "fill": float(p["fill"]), "mass": float(p["mass"]), "time": float(p["time"]),
    } for p in state["points"]]
    veh = [{"id": str(v["id"]).strip(), "mass_limit": float(v["mass_limit"]),
            "time_limit": float(v["time_limit"])} for v in state["vehicles"]]
    done = [{"point": str(d["point"]), "vehicle": str(d["vehicle"]), "mass": float(d["mass"]),
             "time": float(d["time"]), "fill": float(d.get("fill", 0))} for d in (state.get("done") or [])]
    out = {"points": pts, "vehicles": veh, "done": done}
    # координаты (необязательно, метры) — только для порядка объезда, на выбор контейнеров не влияют
    for p, src in zip(pts, state["points"]):
        if _is_xy(src):
            p["x"], p["y"] = float(src["x"]), float(src["y"])
    dep = state.get("depot")
    if isinstance(dep, dict) and _is_xy(dep):
        out["depot"] = {"x": float(dep["x"]), "y": float(dep["y"]), "name": str(dep.get("name", "") or "")}
    return out


def _is_xy(d):
    try:
        return all(isinstance(d.get(k), (int, float)) and not isinstance(d.get(k), bool)
                   and math.isfinite(d[k]) for k in ("x", "y"))
    except (AttributeError, TypeError):
        return False


# ----------------------------------------------------------------------------- импорт файла

_ALIASES = {
    "id": {"id", "точка", "код", "pointid", "point"},
    "name": {"name", "название", "наименование", "адрес"},
    "material": {"material", "материал", "фракция"},
    "fill": {"fill", "заполнение", "заполнение%", "fill%", "заполненность"},
    "mass": {"mass", "масса", "партия", "партиякг", "массакг", "вес", "weight"},
    "time": {"time", "время", "заезд", "заездмин", "времямин", "minutes"},
}


def _clean_header(h: str) -> str:
    return re.sub(r"[\s,()_\-.·]|кг|мин", "", h.strip().lstrip("﻿").casefold())


def _parse_number(raw):
    """'90%' -> 90, '12,5 кг' -> 12.5; не число -> исходная строка (её отметит проверка ввода)."""
    if _is_number(raw):
        return raw
    s = str(raw).strip()
    if s == "":
        return None
    t = re.sub(r"\s*(%|кг|kg|мин|min)\.?$", "", s, flags=re.IGNORECASE).replace(" ", "").replace(" ", "")
    t = t.replace(",", ".")
    try:
        v = float(t)
        return v if math.isfinite(v) else s
    except ValueError:
        return s


def parse_shift_file(text: str, filename: str = "") -> dict:
    """Разбор загруженного файла смены (JSON или CSV).

    Возвращает {ok, points, vehicles?, done?, warnings} или {ok: False, errors}.
    Значения, которые не удалось прочитать как число, сохраняются строкой — проверка ввода
    подсветит конкретное поле, а не отклонит весь файл.
    """
    text = (text or "").lstrip("﻿")
    if not text.strip():
        return {"ok": False, "errors": [{"field": "file", "message": "Файл пустой"}]}
    is_json = filename.lower().endswith(".json") or text.lstrip()[:1] in "[{"
    if is_json:
        import json
        try:
            data = json.loads(text)
        except json.JSONDecodeError as e:
            return {"ok": False, "errors": [{"field": "file", "message": f"JSON не читается: строка {e.lineno}, столбец {e.colno}"}]}
        if isinstance(data, list):
            data = {"points": data}
        if not isinstance(data, dict) or not isinstance(data.get("points"), list):
            return {"ok": False, "errors": [{"field": "file", "message": "В JSON нет списка points"}]}
        out = {"ok": True, "warnings": [], "points": []}
        for p in data["points"]:
            if not isinstance(p, dict):
                return {"ok": False, "errors": [{"field": "file", "message": "Элемент points — не объект"}]}
            out["points"].append({"id": str(p.get("id", "")).strip(), "name": str(p.get("name", "") or ""),
                                  "material": str(p.get("material", "") or ""),
                                  "fill": _parse_number(p.get("fill", "")), "mass": _parse_number(p.get("mass", "")),
                                  "time": _parse_number(p.get("time", ""))})
        if isinstance(data.get("vehicles"), list) and data["vehicles"]:
            out["vehicles"] = [{"id": str(v.get("id", "")).strip(), "mass_limit": _parse_number(v.get("mass_limit", "")),
                                "time_limit": _parse_number(v.get("time_limit", ""))} for v in data["vehicles"]]
        if isinstance(data.get("done"), list):
            out["done"] = data["done"]
        return out

    import csv
    import io
    lines = text.splitlines()
    sample = "\n".join(lines[:5])
    delim = max([";", ",", "\t"], key=lambda d: sample.count(d))
    rows = list(csv.reader(io.StringIO(text), delimiter=delim))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        return {"ok": False, "errors": [{"field": "file", "message": "В CSV нет строк"}]}
    header = [_clean_header(h) for h in rows[0]]
    cols = {}
    for key, names in _ALIASES.items():
        for idx, h in enumerate(header):
            if h in names:
                cols[key] = idx
                break
    missing = [k for k in ("id", "fill", "mass", "time") if k not in cols]
    if missing:
        ru = {"id": "ID", "fill": "заполнение", "mass": "масса/партия", "time": "время/заезд"}
        return {"ok": False, "errors": [{"field": "file", "message":
                "В заголовке CSV нет столбцов: " + ", ".join(ru[m] for m in missing) +
                ". Ожидается: id;name;material;fill;mass;time"}]}
    points, warnings = [], []
    for n, r in enumerate(rows[1:], start=2):
        get = lambda k: r[cols[k]].strip() if k in cols and cols[k] < len(r) else ""
        if len(r) < len(rows[0]):
            warnings.append(f"Строка {n}: меньше столбцов, чем в заголовке")
        points.append({"id": get("id"), "name": get("name"), "material": get("material"),
                       "fill": _parse_number(get("fill")), "mass": _parse_number(get("mass")),
                       "time": _parse_number(get("time"))})
    return {"ok": True, "points": points, "warnings": warnings}


# ----------------------------------------------------------------------------- оптимизация

def _add_key(a, b):
    return (a[0] + b[0], round(a[1] + b[1], 6), round(a[2] + b[2], 6))


def _better(key_a, ord_a, key_b, ord_b) -> bool:
    """key — (срочные, масса, −время): больше лучше; ord — алфавитный ключ списка ID: меньше лучше."""
    if key_a != key_b:
        return key_a > key_b
    return ord_a < ord_b


class _SubsetTable:
    """Лучший допустимый рейс одной машины для каждого подмножества свободных точек.

    free отсортирован по id_key, поэтому список ID подмножества уже в алфавитном порядке.
    best[mask] — индекс лучшего подмножества внутри mask. Сложность n * 2^n.
    """

    def __init__(self, free, rem_mass, rem_time):
        n = len(free)
        size = 1 << n
        mass = [0.0] * size
        tim = [0.0] * size
        urg = [0] * size
        feasible = [False] * size
        feasible[0] = True
        for mask in range(1, size):
            low = mask & -mask
            i = low.bit_length() - 1
            prev = mask ^ low
            mass[mask] = mass[prev] + free[i]["mass"]
            tim[mask] = tim[prev] + free[i]["time"]
            urg[mask] = urg[prev] + (1 if is_urgent(free[i]["fill"]) else 0)
            feasible[mask] = (feasible[prev] and mass[mask] <= rem_mass + EPS
                              and tim[mask] <= rem_time + EPS)
        self.feasible = feasible
        self.keys = [(urg[m], round(mass[m], 6), -round(tim[m], 6)) for m in range(size)]
        keys_of_point = [id_key(p["id"]) for p in free]
        self.ids_of = [tuple(free[i]["id"] for i in range(n) if m >> i & 1) for m in range(size)]
        self.ord_of = [tuple(keys_of_point[i] for i in range(n) if m >> i & 1) for m in range(size)]
        best = [0] * size
        for mask in range(1, size):
            b = mask if feasible[mask] else 0
            m = mask
            while m:
                low = m & -m
                m ^= low
                c = best[mask ^ low]
                if _better(self.keys[c], self.ord_of[c], self.keys[b], self.ord_of[b]):
                    b = c
            best[mask] = b
        self.best = best
        self.feasible_count = sum(feasible)


def _remaining(state):
    rem = {}
    for v in state["vehicles"]:
        used_m = sum(d["mass"] for d in state["done"] if d["vehicle"] == v["id"])
        used_t = sum(d["time"] for d in state["done"] if d["vehicle"] == v["id"])
        rem[v["id"]] = (v["mass_limit"] - used_m, v["time_limit"] - used_t)
    return rem


def _free_points(state):
    done_ids = {d["point"] for d in state["done"]}
    return sorted((p for p in state["points"] if p["id"] not in done_ids), key=lambda p: id_key(p["id"]))


def assign_joint(state):
    """Режим C: совместная точная оптимизация. Возвращает ({vehicle_id: [point ids]}, stats)."""
    free = _free_points(state)
    rem = _remaining(state)
    vs = state["vehicles"]
    full = (1 << len(free)) - 1
    tables = [_SubsetTable(free, *rem[v["id"]]) for v in vs]
    if len(vs) == 1:
        t = tables[0]
        b = t.best[full]
        return {vs[0]["id"]: list(t.ids_of[b])}, {"feasible_trips": [t.feasible_count], "combos": t.feasible_count}
    t1, t2 = tables
    best = None
    combos = 0
    for s1 in range(full + 1):
        if not t1.feasible[s1]:
            continue
        combos += 1
        s2 = t2.best[full ^ s1]
        key = _add_key(t1.keys[s1], t2.keys[s2])
        order = (t1.ord_of[s1], t2.ord_of[s2])
        if best is None or _better(key, order, best[0], best[1]):
            best = (key, order, s1, s2)
    _, _, s1, s2 = best
    return ({vs[0]["id"]: list(t1.ids_of[s1]), vs[1]["id"]: list(t2.ids_of[s2])},
            {"feasible_trips": [t1.feasible_count, t2.feasible_count], "combos": combos})


def assign_sequential(state):
    """Режим B: сначала лучший рейс последней машины, затем предыдущих по оставшимся точкам."""
    rem = _remaining(state)
    taken: set[str] = set()
    result = {}
    for v in reversed(state["vehicles"]):
        free = [p for p in _free_points(state) if p["id"] not in taken]
        t = _SubsetTable(free, *rem[v["id"]])
        ids = list(t.ids_of[t.best[(1 << len(free)) - 1]])
        result[v["id"]] = ids
        taken.update(ids)
    return {v["id"]: result[v["id"]] for v in state["vehicles"]}, {}


def assign_greedy(state):
    """Режим A: точки по порядку ID, первая машина (по номеру), которой хватает обоих лимитов."""
    rem = {k: list(v) for k, v in _remaining(state).items()}
    result = {v["id"]: [] for v in state["vehicles"]}
    for p in _free_points(state):
        for v in state["vehicles"]:
            rm, rt = rem[v["id"]]
            if p["mass"] <= rm + EPS and p["time"] <= rt + EPS:
                result[v["id"]].append(p["id"])
                rem[v["id"]] = [rm - p["mass"], rt - p["time"]]
                break
    return result, {}


MODES = {"C": assign_joint, "B": assign_sequential, "A": assign_greedy}
MODE_TITLES = {
    "C": "C — совместная оптимизация",
    "B": "B — раздельно: сначала М2, затем М1",
    "A": "A — по порядку ID, первая подходящая машина",
}


# ----------------------------------------------------------------------------- отчёт

def _fmt(x):
    return f"{_num(x)}"


def _formula(items, key, unit):
    """'A 30 + C 25 = 55 кг' — каждое слагаемое привязано к строке таблицы."""
    if not items:
        return f"0 {unit}"
    total = _num(sum(x[key] for x in items))
    if len(items) == 1:
        return f"{items[0]['point']} {_fmt(items[0][key])} = {total} {unit}"
    return " + ".join(f"{x['point']} {_fmt(x[key])}" for x in items) + f" = {total} {unit}"


def build_plan(state: dict, mode: str = "C") -> dict:
    """Полный ответ для экрана: план по машинам, итоги, остатки, причины пропусков."""
    errors = validate(state)
    if errors:
        return {"ok": False, "errors": errors}
    st = normalize(state)
    t0 = _time.perf_counter()
    assignment, stats = MODES[mode](st)
    runtime_ms = (_time.perf_counter() - t0) * 1000
    by_id = {p["id"]: p for p in st["points"]}
    done_ids = {d["point"] for d in st["done"]}

    vehicles_out = []
    fleet = {"urgent": 0, "mass": 0.0, "time": 0.0, "points": 0}
    fleet_items = []
    for idx, v in enumerate(st["vehicles"]):
        done = [d for d in st["done"] if d["vehicle"] == v["id"]]
        planned = [by_id[i] for i in assignment.get(v["id"], [])]
        dm = sum(d["mass"] for d in done)
        dt = sum(d["time"] for d in done)
        tm = dm + sum(p["mass"] for p in planned)
        tt = dt + sum(p["time"] for p in planned)
        done_items = [{"point": d["point"], "mass": _num(d["mass"]), "time": _num(d["time"]),
                       "fill": _num(d["fill"]), "urgent": is_urgent(d["fill"]),
                       "name": by_id.get(d["point"], {}).get("name", ""),
                       "material": by_id.get(d["point"], {}).get("material", ""), "done": True} for d in done]
        plan_items = [{"point": p["id"], "mass": _num(p["mass"]), "time": _num(p["time"]), "fill": _num(p["fill"]),
                       "urgent": is_urgent(p["fill"]), "name": p["name"], "material": p["material"],
                       "done": False} for p in planned]
        all_items = done_items + plan_items
        fleet_items += all_items
        urgent = sum(1 for x in all_items if x["urgent"])
        vo = {
            "id": v["id"], "number": idx + 1,
            "mass_limit": _num(v["mass_limit"]), "time_limit": _num(v["time_limit"]),
            "done": done_items, "planned": plan_items,
            "mass_done": _num(dm), "time_done": _num(dt),
            "mass_total": _num(tm), "time_total": _num(tt),
            "rem_mass": _num(max(0.0, v["mass_limit"] - tm)),
            "rem_time": _num(max(0.0, v["time_limit"] - tt)),
            "over_mass": _num(max(0.0, dm - v["mass_limit"])),
            "over_time": _num(max(0.0, dt - v["time_limit"])),
            "urgent": urgent,
            "mass_formula": _formula(all_items, "mass", "кг"),
            "time_formula": _formula(all_items, "time", "мин"),
            "urgent_ids": [x["point"] for x in all_items if x["urgent"]],
        }
        vo["blocked"] = vo["over_mass"] > 0 or vo["over_time"] > 0
        vehicles_out.append(vo)
        fleet["urgent"] += urgent
        fleet["mass"] += tm
        fleet["time"] += tt
        fleet["points"] += len(all_items)

    assigned = {i for ids in assignment.values() for i in ids}
    postponed = []
    for p in sorted(st["points"], key=lambda p: (not is_urgent(p["fill"]), id_key(p["id"]))):
        if p["id"] in assigned or p["id"] in done_ids:
            continue
        reasons = []
        for vo in vehicles_out:
            r = {"vehicle": vo["id"], "limits": []}
            if vo["blocked"]:
                r["limits"] = [k for k in ("mass", "time") if vo[f"over_{k}"] > 0]
                r["text"] = (f"{vo['id']}: уже выполненные заезды превышают лимит "
                             f"({_describe_over(vo)}) — добавление запрещено")
            else:
                over_m = vo["mass_total"] + p["mass"] - vo["mass_limit"]
                over_t = vo["time_total"] + p["time"] - vo["time_limit"]
                parts = []
                if over_m > EPS:
                    r["limits"].append("mass")
                    parts.append(f"масса: {_fmt(vo['mass_total'])} + {_fmt(p['mass'])} = "
                                 f"{_fmt(vo['mass_total'] + p['mass'])} кг > лимита {_fmt(vo['mass_limit'])} "
                                 f"(+{_fmt(over_m)} кг)")
                if over_t > EPS:
                    r["limits"].append("time")
                    parts.append(f"время: {_fmt(vo['time_total'])} + {_fmt(p['time'])} = "
                                 f"{_fmt(vo['time_total'] + p['time'])} мин > лимита {_fmt(vo['time_limit'])} "
                                 f"(+{_fmt(over_t)} мин)")
                alone = p["mass"] <= vo["mass_limit"] - vo["mass_done"] + EPS and \
                    p["time"] <= vo["time_limit"] - vo["time_done"] + EPS
                r["mass_over"] = _num(max(0, over_m))
                r["time_over"] = _num(max(0, over_t))
                r["fits_empty"] = alone
                if parts:
                    tail = ""
                    if not alone:
                        tail = (" — не помещается даже в остаток после выполненных заездов" if vo["done"]
                                else " — не помещается даже в пустую машину")
                    r["text"] = f"{vo['id']}: " + "; ".join(parts) + tail
                else:
                    r["text"] = f"{vo['id']}: по лимитам помещается, но этот режим её не выбрал"
            reasons.append(r)
        postponed.append({"point": p["id"], "name": p["name"], "material": p["material"],
                          "urgent": is_urgent(p["fill"]),
                          "fill": _num(p["fill"]), "mass": _num(p["mass"]), "time": _num(p["time"]),
                          "reasons": reasons})

    explanation = _explain(st, vehicles_out, postponed, assigned)
    coords = {p["id"]: (p["x"], p["y"]) for p in st["points"] if "x" in p}
    depot = (st["depot"]["x"], st["depot"]["y"]) if "depot" in st else None
    for vo in vehicles_out:
        last = vo["done"][-1]["point"] if vo["done"] else None
        vo["route"] = route_for(vo["planned"], coords, depot, last)
    return {
        "ok": True, "mode": mode, "mode_title": MODE_TITLES[mode],
        "vehicles": vehicles_out,
        "fleet": {"urgent": fleet["urgent"], "mass": _num(fleet["mass"]), "time": _num(fleet["time"]),
                  "points": fleet["points"],
                  "mass_formula": _formula(fleet_items, "mass", "кг"),
                  "time_formula": _formula(fleet_items, "time", "мин"),
                  "urgent_ids": [x["point"] for x in fleet_items if x["urgent"]],
                  "new_points": len(assigned)},
        "postponed": postponed,
        "postponed_urgent": sum(1 for p in postponed if p["urgent"]),
        "empty": not assigned,
        "explanation": explanation,
        "stats": stats, "runtime_ms": round(runtime_ms, 3),
        "conditions": st,  # исходные условия рядом с результатом
    }


def _describe_over(vo):
    parts = []
    if vo["over_mass"] > 0:
        parts.append(f"масса {_fmt(vo['mass_done'])} > {_fmt(vo['mass_limit'])} кг, +{_fmt(vo['over_mass'])} кг")
    if vo["over_time"] > 0:
        parts.append(f"время {_fmt(vo['time_done'])} > {_fmt(vo['time_limit'])} мин, +{_fmt(vo['over_time'])} мин")
    return "; ".join(parts)


def _explain(st, vehicles_out, postponed, assigned):
    lines = []
    free = _free_points(st)
    if not st["points"]:
        return ["В списке нет ни одного контейнера — добавьте контейнеры или загрузите список из файла."]
    if not assigned:
        if not free:
            lines.append("Все контейнеры уже забраны — ехать больше некуда.")
        else:
            lines.append("Ни один из оставшихся контейнеров не помещается в машину — новых поездок нет.")
            for vo in vehicles_out:
                if vo["blocked"]:
                    lines.append(f"{vo['id']}: машина уже везёт больше нового лимита "
                                 f"({_describe_over(vo)}).")
                    continue
                rm = vo["mass_limit"] - vo["mass_done"]
                rt = vo["time_limit"] - vo["time_done"]
                min_t = min(free, key=lambda p: p["time"])
                min_m = min(free, key=lambda p: p["mass"])
                why = []
                if min_t["time"] > rt + EPS:
                    why.append(f"самая короткая поездка — к контейнеру {min_t['id']}, {_fmt(min_t['time'])} мин, "
                               f"а у машины осталось только {_fmt(rt)} мин")
                if min_m["mass"] > rm + EPS:
                    why.append(f"самый лёгкий контейнер — {min_m['id']}, {_fmt(min_m['mass'])} кг, "
                               f"а машина может взять только {_fmt(rm)} кг")
                if not why:
                    why.append(f"ни один контейнер не подходит одновременно и по весу (свободно {_fmt(rm)} кг), "
                               f"и по времени (свободно {_fmt(rt)} мин)")
                lines.append(f"{vo['id']}: " + "; ".join(why) + ".")
        return lines
    urgent_free = [p for p in free if is_urgent(p["fill"])]
    got = [p["id"] for p in urgent_free if p["id"] in assigned]
    total_new = len(assigned)
    lines.append(f"1) Срочные точки (≥ {URGENT_FILL} %): в план вошли {len(got)} из {len(urgent_free)} свободных"
                 + (f" — {', '.join(got)}." if got else "."))
    m = sum(p["mass"] for p in free if p["id"] in assigned)
    t = sum(p["time"] for p in free if p["id"] in assigned)
    lines.append(f"2) При этом числе срочных выбран вариант с наибольшей массой: новые точки дают {_fmt(m)} кг.")
    lines.append(f"3) Среди вариантов с той же массой — наименьшее суммарное время: {_fmt(t)} мин; "
                 f"при полном совпадении — первый по алфавиту список ID.")
    lines.append(f"Всего в плане новых точек: {total_new}, отложено: {len(postponed)}.")
    return lines


def compare_modes(state: dict) -> dict:
    out = {}
    for m in ("A", "B", "C"):
        r = build_plan(state, m)
        if not r["ok"]:
            return r
        out[m] = {"title": r["mode_title"], "fleet": r["fleet"],
                  "assignment": {v["id"]: [p["point"] for p in v["planned"]] for v in r["vehicles"]},
                  "runtime_ms": r["runtime_ms"]}
    return {"ok": True, "modes": out}
