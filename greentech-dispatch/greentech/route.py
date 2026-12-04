"""Порядок объезда: в каком порядке машине забирать уже выбранные контейнеры.

Выбор контейнеров (какие везти сегодня) делает planner.py — по правилам задания.
Здесь решается второй вопрос: в каком порядке их объехать, чтобы проехать меньше
и не оставлять переполненные контейнеры на конец смены.

* Если у контейнеров есть координаты (x, y в метрах, как в сменах карты кампусов),
  считается точный кратчайший круг «выезд → все контейнеры → выезд» (динамика по
  подмножествам, Хелд — Карп) в двух вариантах:
    1) просто кратчайший;
    2) кратчайший при условии «сначала все срочные (≥ 85 %)».
  Берётся вариант 2, если он длиннее не более чем на 15 % (+150 м) — переполненные
  контейнеры важнее пары сотен метров; иначе вариант 1.
* Если координат нет (смены из задания), порядок — по заполненности: сначала самые полные.

Расстояние — по прямой, умноженное на 1,3 (дороги не прямые); скорость 20 км/ч.
Это оценка для подсказки водителю, лимиты времени задания она не меняет.
"""
from __future__ import annotations

import math

ROAD_FACTOR = 1.3
SPEED_M_PER_MIN = 20000 / 60
URGENT_FILL = 85
EXACT_MAX = 12            # точный перебор до 12 остановок на машину (12 * 2^12 состояний)
URGENT_EXTRA_SHARE = 0.15
URGENT_EXTRA_M = 150


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1]) * ROAD_FACTOR


def _tour_len(order, pos, depot, start=None):
    pts = [start or depot] + [pos[i] for i in order] + [depot]
    return sum(_dist(pts[k], pts[k + 1]) for k in range(len(pts) - 1))


def _held_karp(n, d0, d, allowed=None, de=None):
    """Кратчайший путь из старта через все n точек к выезду.
    d0[i] — от старта до i, de[i] — от i до выезда (по умолчанию = d0, т. е. круг),
    d[i][j] — между точками. allowed(mask, j) — можно ли идти в j.
    Возвращает (длина, порядок) или (inf, None). При равной длине — порядок с меньшими номерами."""
    INF = float("inf")
    de = d0 if de is None else de
    full = (1 << n) - 1
    best = [[INF] * n for _ in range(1 << n)]
    prev = [[-1] * n for _ in range(1 << n)]
    for j in range(n):
        if allowed is None or allowed(0, j):
            best[1 << j][j] = d0[j]
    for mask in range(1, 1 << n):
        row = best[mask]
        for j in range(n):
            cur = row[j]
            if cur == INF:
                continue
            for k in range(n):
                if mask >> k & 1 or (allowed is not None and not allowed(mask, k)):
                    continue
                nm = mask | 1 << k
                val = cur + d[j][k]
                if val < best[nm][k] - 1e-9:
                    best[nm][k] = val
                    prev[nm][k] = j
    end, total = -1, INF
    for j in range(n):
        val = best[full][j] + de[j]
        if val < total - 1e-9:
            end, total = j, val
    if end < 0:
        return INF, None
    order, mask = [], full
    while end >= 0:
        order.append(end)
        end, mask = prev[mask][end], mask & ~(1 << end)
    return total, order[::-1]


def _greedy_2opt(n, d0, d, first=None, de=None):
    """Для больших списков: ближайший сосед + улучшение 2-opt. first — номера, которые идут первыми."""
    first = list(first or [])
    rest = [i for i in range(n) if i not in first]

    def nn(group, start_d):
        out, left, cur = [], set(group), None
        while left:
            k = min(left, key=lambda i: (start_d[i] if cur is None else d[cur][i], i))
            out.append(k)
            left.remove(k)
            cur = k
        return out

    a = nn(first, d0)
    b = nn(rest, d0 if not a else d[a[-1]])
    order = a + b

    de = d0 if de is None else de

    def length(o):
        return d0[o[0]] + sum(d[o[i]][o[i + 1]] for i in range(len(o) - 1)) + de[o[-1]]

    blocks = [(0, len(a)), (len(a), len(order))] if a else [(0, len(order))]
    improved = True
    while improved:
        improved = False
        for lo, hi in blocks:
            for i in range(lo, hi - 1):
                for j in range(i + 1, hi):
                    cand = order[:i] + order[i:j + 1][::-1] + order[j + 1:]
                    if length(cand) < length(order) - 1e-9:
                        order, improved = cand, True
    return length(order), order


def _solve(stops, pos, depot, urgent_first, start):
    n = len(stops)
    d0 = [_dist(start, pos[s["point"]]) for s in stops]
    de = [_dist(depot, pos[s["point"]]) for s in stops]
    d = [[_dist(pos[a["point"]], pos[b["point"]]) for b in stops] for a in stops]
    urg_mask = 0
    for i, s in enumerate(stops):
        if s.get("_urgent"):
            urg_mask |= 1 << i
    if n <= EXACT_MAX:
        allowed = None
        if urgent_first and urg_mask:
            def allowed(mask, k):
                return bool(urg_mask >> k & 1) or (mask & urg_mask) == urg_mask
        return _held_karp(n, d0, d, allowed, de)
    first = [i for i in range(n) if urg_mask >> i & 1] if urgent_first else None
    return _greedy_2opt(n, d0, d, first, de)


def _by_fill(items):
    return sorted(items, key=lambda x: (-(x["fill"] >= URGENT_FILL), -x["fill"], str(x["point"])))


def _m(x):
    return int(round(x / 10.0) * 10)


def km_text(m):
    if m < 1000:
        return f"{_m(m)} м"
    return f"{m / 1000:.1f}".replace(".", ",") + " км"


def route_for(planned, coords, depot, start_id=None):
    """planned — пункты плана одной машины (point, fill, urgent, …).
    coords — {id: (x, y)}, depot — (x, y) или None.
    start_id — где машина сейчас (последний забранный контейнер); None — на выезде.
    Возвращает описание маршрута."""
    if not planned:
        return {"order": [], "geo": False, "strategy": "none", "legs": [], "length_m": 0, "drive_min": 0,
                "why": []}
    geo = depot is not None and all(p["point"] in coords for p in planned)
    if not geo:
        order = [p["point"] for p in _by_fill(planned)]
        first = _by_fill(planned)[0]
        why = [f"Сначала — самые заполненные: первым {first['point']} ({_fmt_pct(first['fill'])})."
               if len(planned) > 1 else f"Одна остановка — {first['point']}."]
        if len(planned) > 1:
            why.append("Координат контейнеров нет, поэтому порядок — по заполненности, а не по расстоянию.")
        return {"order": order, "geo": False, "strategy": "by_fill", "legs": [], "length_m": None,
                "drive_min": None, "why": why}

    stops = [dict(p, _urgent=p["fill"] >= URGENT_FILL) for p in planned]
    pos = {p["point"]: tuple(coords[p["point"]]) for p in planned}
    depot = tuple(depot)
    start = tuple(coords[start_id]) if start_id in coords else depot
    start_name = start_id if start_id in coords else "выезд"
    short_len, short_idx = _solve(stops, pos, depot, False, start)
    has_urgent = any(s["_urgent"] for s in stops)
    has_plain = any(not s["_urgent"] for s in stops)
    strategy, idx, length = "shortest", short_idx, short_len
    urg_len = short_len
    if has_urgent and has_plain:
        urg_len, urg_idx = _solve(stops, pos, depot, True, start)
        if urg_len <= short_len * (1 + URGENT_EXTRA_SHARE) + URGENT_EXTRA_M:
            strategy, idx, length = "urgent_first", urg_idx, urg_len
    order = [stops[i]["point"] for i in idx]
    naive = [p["point"] for p in planned]
    naive_len = _tour_len(naive, pos, depot, start)
    pts = [(start_name, start)] + [(o, pos[o]) for o in order] + [("выезд", depot)]
    legs = [{"from": pts[k][0], "to": pts[k + 1][0], "m": _m(_dist(pts[k][1], pts[k + 1][1]))}
            for k in range(len(pts) - 1)]
    drive = length / SPEED_M_PER_MIN

    why = []
    first = next(s for s in stops if s["point"] == order[0])
    if strategy == "urgent_first":
        urg_ids = [o for o in order if next(s for s in stops if s["point"] == o)["_urgent"]]
        extra = urg_len - short_len
        why.append(f"Сначала срочные ({', '.join(urg_ids)}) — их заполненность 85 % и выше, "
                   "чтобы они не переполнились, пока машина объезжает остальные.")
        if extra > 5:
            why.append(f"Это всего на {km_text(extra)} длиннее самого короткого маршрута — "
                       "переполненный контейнер важнее.")
        else:
            why.append("Этот порядок ещё и самый короткий.")
    else:
        why.append(f"Самый короткий маршрут: {km_text(length)} с возвратом на выезд.")
        if has_urgent and has_plain:
            why.append(f"Объезд «сначала все срочные» вышел бы длиннее на {km_text(urg_len - short_len)} — "
                       "слишком большой крюк, поэтому срочные забираются по пути.")
        elif has_urgent:
            why.append("Все контейнеры в плане срочные — порядок только по расстоянию.")
    if naive_len - length > 20 and order != naive:
        why.append(f"Объезд по порядку списка — {km_text(naive_len)}, этот маршрут короче на "
                   f"{km_text(naive_len - length)}.")
    where = "от точки выезда" if start_name == "выезд" else f"от {start_name}, где машина сейчас"
    why.append(f"Начать с {first['point']}: {km_text(_dist(start, pos[first['point']]))} {where}.")
    return {"order": order, "geo": True, "strategy": strategy, "start": start_name, "legs": legs,
            "length_m": _m(length),
            "drive_min": max(1, round(drive)), "naive_m": _m(naive_len), "shortest_m": _m(short_len),
            "why": why}


def _fmt_pct(x):
    return f"{int(x) if float(x).is_integer() else x} %"
