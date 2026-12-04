"""Собирает демо-карту кампусов (КБТУ, UIB, AITU) из OpenStreetMap и расставляет на ней контейнеры.

    python tools/build_campus_map.py            # докачать недостающие участки (нужен интернет) и собрать
    python tools/build_campus_map.py --refresh  # скачать все участки заново
    python tools/build_campus_map.py --offline  # собрать только из уже скачанного (runtime/osm/*.json)

Результат:
    data/map/campus_map.json — здания, дороги, зелень, вода, деревья, контейнеры (метры от центра участка)
    data/shift_kbtu.json, data/shift_uib.json, data/shift_aitu.json — готовые смены для диспетчерской

Данные карты © участники OpenStreetMap, лицензия ODbL (https://www.openstreetmap.org/copyright).
Контейнеры, заполнение, вес и время — учебные, придуманы для демонстрации.
"""
import argparse
import json
import math
import os
import random
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "runtime", "osm")
OUT = os.path.join(ROOT, "data", "map", "campus_map.json")
MIRRORS = ["https://overpass-api.de/api/interpreter",
           "https://overpass.kumi.systems/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]

# участок карты: центр, полуразмер квадрата (м), «якоря» — объекты OSM, которые принадлежат вузу
SITES = [
    {"key": "kbtu", "uni": "КБТУ", "title": "КБТУ — главный корпус", "city": "Алматы",
     "address": "ул. Толе би, 59", "lat": 43.25570, "lon": 76.94310, "half": 300,
     "anchors": [("relation", 3206854)], "prefix": "KB", "containers": 6,
     "campus_name": "Главный корпус КБТУ",
     "note": "Исторический корпус КБТУ занимает целый квартал; внутри него — научная библиотека КБТУ."},
    {"key": "kbtu_dorm", "uni": "КБТУ", "title": "КБТУ — кампус в Тастаке", "city": "Алматы", "osm_names": True,
     "address": "ул. Тургута Озала, 70/1, 70/2, 80; ул. Аносова, 53А", "lat": 43.25235, "lon": 76.88260, "half": 260,
     "anchors": [("way", 51980395), ("way", 51980396), ("way", 247653026), ("way", 51980579), ("way", 457002023)],
     "prefix": "KD", "containers": 7, "campus_name": "Новый корпус КБТУ",
     "note": "Три общежития, корпус на Аносова, 53А и три новых здания на территории вуза. По новостям 2023 года, КБТУ "
             "построил здесь общежитие на 980 мест (два жилых корпуса) и спорткомплекс; в OpenStreetMap эти здания "
             "пока без названий и этажности, поэтому высота задана условно."},
    {"key": "uib", "uni": "UIB", "title": "UIB — Университет международного бизнеса", "city": "Алматы",
     "address": "пр. Абая, 8а", "lat": 43.24200, "lon": 76.94940, "half": 280,
     "anchors": [("way", 1458827593), ("node", 5248621052)], "prefix": "UB", "containers": 5,
     "campus_name": "Корпус UIB",
     "note": "Других корпусов и общежитий UIB в открытых источниках найти не удалось. Здания на пр. Абая, 8г "
             "рядом относятся к соседнему вузу, поэтому не подсвечены. Если у UIB есть общежитие — назовите адрес, и его можно добавить."},
    {"key": "aitu", "uni": "AITU", "title": "Astana IT University — павильон C1", "city": "Астана",
     "address": "пр. Мангилик Ел, 55/11, блок C1 (EXPO)", "lat": 51.09086, "lon": 71.41841, "half": 340,
     "anchors": [("node", 10575843769)], "prefix": "AI", "containers": 5,
     "campus_name": "AITU, павильон C1 (блоки C1.1–C1.3)", "short_name": "AITU, павильон C1",
     "note": "Учебный корпус AITU — павильон C1 бизнес-центра EXPO из трёх блоков: C1.1, C1.2, C1.3. "
             "Там же столовая, библиотека, концертный зал, спортзал и коворкинг."},
    {"key": "aitu_res", "uni": "AITU", "title": "AITU — жильё в ЖК EXPO Residence", "city": "Астана",
     "address": "пр. Кабанбай батыра, 60 и 60А", "lat": 51.09200, "lon": 71.40680, "half": 480, "raw": "aitu_res_big",
     "anchors": [("way", 1455980755)], "prefix": "AR", "containers": 5, "min_campus_area": 150,
     "campus_name": "ЖК EXPO Residence (квартиры AITU)", "short_name": "EXPO Residence", "house_in_name": True,
     "note": "По данным СМИ, AITU выкупил в этом жилом комплексе 140 квартир для студентов и сотрудников. "
             "В каких именно домах — не опубликовано, поэтому подсвечен весь комплекс."},
]

# Объединённые карты вузов: части ставятся на одну подложку.
#   real    — по настоящим координатам (части рядом, их квадраты стыкуются);
#   islands — части далеко: каждая — свой «остров» в верном направлении, расстояние между ними сжато и подписано.
COMBINE = [
    {"key": "kbtu", "parts": ["kbtu", "kbtu_dorm"], "mode": "islands", "gap": 170,
     "title": "КБТУ — главный корпус и кампус в Тастаке", "uni": "КБТУ", "city": "Алматы",
     "address": "ул. Толе би, 59 · Тастак: ул. Тургута Озала, 70/1, 70/2, 80; ул. Аносова, 53А",
     "labels": ["Главный корпус · Толе би, 59", "Кампус в Тастаке · общежития"],
     "link": "≈ {km} км по прямой · по дорогам ≈ 6–7 км, 15–25 мин на машине",
     "note": "Главный корпус и кампус в Тастаке стоят на одной карте, но расстояние между ними сжато: "
             "на самом деле ≈ {km} км по прямой. Направление (Тастак — к западу) сохранено."},
    {"key": "aitu", "parts": ["aitu", "aitu_res"], "mode": "real",
     "title": "Astana IT University — павильон C1 и EXPO Residence", "uni": "AITU", "city": "Астана",
     "address": "пр. Мангилик Ел, 55/11, блок C1 (EXPO) · пр. Кабанбай батыра, 60 и 60А",
     "link": "≈ {m} м · 10–15 мин пешком",
     "note": "Учебный корпус и жильё показаны в настоящем масштабе: от павильона C1 до ЖК EXPO Residence ≈ {m} м."},
]

SHIFTS = [
    {"file": "shift_kbtu.json", "sites": ["kbtu", "kbtu_dorm"], "map": "kbtu",
     "title": "Карта: КБТУ (главный корпус и Тастак), 2 машины",
     "vehicles": [{"id": "М1", "mass_limit": 90, "time_limit": 60}, {"id": "М2", "mass_limit": 70, "time_limit": 50}]},
    {"file": "shift_uib.json", "sites": ["uib"], "map": "uib", "title": "Карта: UIB (пр. Абая, 8а), 1 машина",
     "vehicles": [{"id": "М1", "mass_limit": 60, "time_limit": 45}]},
    {"file": "shift_aitu.json", "sites": ["aitu", "aitu_res"], "map": "aitu",
     "title": "Карта: Astana IT University (павильон C1 и EXPO Residence), 2 машины",
     "vehicles": [{"id": "М1", "mass_limit": 70, "time_limit": 50}, {"id": "М2", "mass_limit": 50, "time_limit": 40}]},
]

GREEN_LANDUSE = {"grass", "forest", "recreation_ground", "meadow", "village_green", "orchard", "allotments"}
GREEN_LEISURE = {"park", "garden", "playground", "dog_park"}
SPORT_LEISURE = {"pitch", "stadium", "track", "sports_centre"}
ROAD_WIDTH = {"motorway": 16, "trunk": 16, "primary": 14, "secondary": 12, "tertiary": 10, "unclassified": 7,
              "residential": 7, "living_street": 6, "service": 4.5, "pedestrian": 6, "footway": 2.2, "path": 1.8,
              "cycleway": 2, "steps": 2, "track": 3}
DEFAULT_LEVELS = {"university": 4, "college": 4, "school": 3, "dormitory": 5, "apartments": 5, "residential": 5,
                  "house": 2, "detached": 2, "semidetached_house": 2, "terrace": 2, "garage": 1, "garages": 1, "shed": 1,
                  "roof": 1, "kiosk": 1, "service": 1, "commercial": 4, "office": 6, "retail": 2, "industrial": 2,
                  "warehouse": 2, "kindergarten": 2, "hospital": 5, "church": 3, "mosque": 2, "hotel": 8,
                  "construction": 2, "public": 3, "civic": 3}


# ----------------------------------------------------------------------------------- загрузка
def overpass(q):
    data = urllib.parse.urlencode({"data": q}).encode()
    last = None
    for attempt in range(3):
        for url in MIRRORS:
            try:
                req = urllib.request.Request(url, data=data, headers={"User-Agent": "greentech-campus-demo/1.0"})
                with urllib.request.urlopen(req, timeout=180) as r:
                    return json.loads(r.read().decode("utf-8"))
            except Exception as e:  # noqa: BLE001 — пробуем следующее зеркало
                last = e
                print(f"  зеркало {url} не ответило: {e}", file=sys.stderr)
        time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"Overpass недоступен: {last}")


def fetch(site):
    lat, lon = site["lat"], site["lon"]
    r = site["half"] * 1.25  # прямоугольник легче для сервера, чем круг (around)
    dlat, dlon = r / 110574.0, r / (111320.0 * math.cos(math.radians(lat)))
    a = f"({lat - dlat:.6f},{lon - dlon:.6f},{lat + dlat:.6f},{lon + dlon:.6f})"
    q = f"""[out:json][timeout:150];
(
  way["building"]{a}; relation["building"]{a};
  way["highway"]{a};
  way["landuse"]{a}; relation["landuse"]{a};
  way["leisure"]{a}; relation["leisure"]{a};
  way["natural"]{a}; relation["natural"="water"]{a};
  way["amenity"~"university|college|school|parking|kindergarten"]{a}; relation["amenity"~"university|college"]{a};
  way["waterway"]{a};
  node["natural"="tree"]{a};
  node["amenity"="university"]{a};
);
out geom;"""
    return overpass(q)


# ----------------------------------------------------------------------------------- геометрия
def projector(lat0, lon0):
    kx = math.cos(math.radians(lat0)) * 111320.0
    ky = 110574.0
    return lambda lat, lon: ((lon - lon0) * kx, (lat - lat0) * ky)


def area(poly):
    s = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        s += x1 * y2 - x2 * y1
    return s / 2


def centroid(poly):
    a = area(poly)
    if abs(a) < 1e-6:
        return sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)
    cx = cy = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        f = x1 * y2 - x2 * y1
        cx += (x1 + x2) * f
        cy += (y1 + y2) * f
    return cx / (6 * a), cy / (6 * a)


def inside(pt, poly):
    x, y = pt
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi:
            c = not c
        j = i
    return c


def seg_dist(p, a, b):
    px, py = p
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def poly_dist(p, poly):
    return min(seg_dist(p, poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly)))


def simplify(pts, eps=0.5):
    """Дуглас — Пекер для открытой линии."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    idx, dmax = 0, 0
    for i in range(1, len(pts) - 1):
        d = seg_dist(pts[i], a, b)
        if d > dmax:
            idx, dmax = i, d
    if dmax > eps:
        return simplify(pts[:idx + 1], eps)[:-1] + simplify(pts[idx:], eps)
    return [a, b]


def clean_ring(ring):
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    if len(ring) < 3:
        return None
    # упрощаем, разрезав кольцо в двух точках
    half = len(ring) // 2
    r = simplify(ring[:half + 1]) [:-1] + simplify(ring[half:] + [ring[0]])[:-1]
    if len(r) < 3 or abs(area(r)) < 4:
        return None
    if area(r) < 0:  # все кольца — против часовой стрелки
        r = r[::-1]
    return [[round(x, 1), round(y, 1)] for x, y in r]


def join_rings(ways):
    """Собирает замкнутые кольца из кусков (для мультиполигонов)."""
    segs = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while segs:
        cur = segs.pop()
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]:
                    cur += s[1:]
                elif s[-1] == cur[-1]:
                    cur += s[::-1][1:]
                elif s[-1] == cur[0]:
                    cur = s[:-1] + cur
                elif s[0] == cur[0]:
                    cur = s[::-1][:-1] + cur
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if cur[0] == cur[-1]:
            rings.append(cur)
    return rings


def outer_rings(el, proj):
    """Внешние кольца объекта OSM (way или multipolygon relation) в метрах."""
    if el["type"] == "way":
        g = el.get("geometry") or []
        pts = [proj(p["lat"], p["lon"]) for p in g if p]
        if len(pts) >= 4 and pts[0] == pts[-1]:
            return [pts]
        return []
    if el["type"] == "relation":
        ways = []
        for m in el.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") in ("outer", "") and m.get("geometry"):
                ways.append([proj(p["lat"], p["lon"]) for p in m["geometry"] if p])
        return join_rings([[tuple(p) for p in w] for w in ways])
    return []


def line_of(el, proj):
    g = el.get("geometry") or []
    return [proj(p["lat"], p["lon"]) for p in g if p]


def height_of(tags):
    h = tags.get("height", "").replace("m", "").replace(",", ".").strip()
    try:
        if h:
            return max(3.0, min(200.0, float(h)))
    except ValueError:
        pass
    lv = tags.get("building:levels", "").replace(",", ".").strip()
    try:
        if lv:
            return max(1, min(60, float(lv))) * 3.3 + 0.8
    except ValueError:
        pass
    b = tags.get("building", "yes")
    return DEFAULT_LEVELS.get(b, 3) * 3.3 + 0.8


# ----------------------------------------------------------------------------------- сборка участка
def build_site(site, raw):
    proj = projector(site["lat"], site["lon"])
    H = site["half"]
    box = H * 1.08

    def near(pts):
        return any(abs(x) <= box and abs(y) <= box for x, y in pts)

    anchors = {(t, i) for t, i in site["anchors"]}
    anchor_polys, anchor_pts = [], []
    for el in raw["elements"]:
        if (el["type"], el["id"]) in anchors:
            if el["type"] == "node":
                anchor_pts.append(proj(el["lat"], el["lon"]))
            else:
                anchor_polys += outer_rings(el, proj)

    buildings, roads, green, sport, water, parking, trees = [], [], [], [], [], [], []
    for el in raw["elements"]:
        t = el.get("tags", {})
        if el["type"] == "node":
            if t.get("natural") == "tree":
                p = proj(el["lat"], el["lon"])
                if abs(p[0]) < H and abs(p[1]) < H:
                    trees.append([round(p[0], 1), round(p[1], 1), 1])
            continue
        if "building" in t and t.get("building") not in ("no",) and "building:part" not in t:
            for ring in outer_rings(el, proj):
                r = clean_ring(ring)
                if not r:
                    continue
                c = centroid(r)
                if abs(c[0]) > H or abs(c[1]) > H:
                    continue
                is_anchor = (el["type"], el["id"]) in anchors
                big_enough = abs(area(r)) >= site.get("min_campus_area", 120)  # будки охраны и киоски — не корпуса
                in_anchor_area = big_enough and any(inside(c, ap) for ap in anchor_polys if abs(area(ap)) > 1500)
                has_anchor_node = any(inside(p, r) for p in anchor_pts)
                campus = is_anchor or in_anchor_area or has_anchor_node
                b = {"p": r, "h": round(height_of(t), 1)}
                if campus:
                    b["campus"] = 1
                    hn = t.get("addr:housenumber", "")
                    base = t.get("name") if site.get("osm_names") and t.get("name") else site["campus_name"]
                    b["name"] = base + (f", {hn}" if hn and len(site["anchors"]) > 2 else "")
                    if t.get("name"):
                        b["osm"] = t["name"]
                    if hn:
                        b["hn"] = hn
                elif t.get("name"):
                    b["name"] = t["name"]
                if t.get("building") in ("dormitory",) or "Общежит" in t.get("name", "") or "Жатақхана" in t.get("name", ""):
                    b["kind"] = "dorm"
                buildings.append(b)
            continue
        hw = t.get("highway")
        if hw and el["type"] == "way" and t.get("area") != "yes":
            if hw in ("construction", "proposed", "platform", "corridor", "elevator", "bus_stop"):
                continue
            pts = line_of(el, proj)
            if len(pts) >= 2 and near(pts):
                pts = simplify(pts, 0.6)
                w = ROAD_WIDTH.get(hw.replace("_link", ""), 5)
                if t.get("lanes", "").isdigit() and hw not in ("footway", "path", "service"):
                    w = max(w, int(t["lanes"]) * 3.3)
                roads.append({"l": [[round(x, 1), round(y, 1)] for x, y in pts], "w": w,
                              "k": "foot" if hw in ("footway", "path", "pedestrian", "steps", "cycleway", "track") else "car",
                              "major": 1 if hw in ("primary", "secondary", "trunk", "tertiary", "motorway") else 0,
                              "name": t.get("name", "")})
            continue
        kind = None
        if t.get("landuse") in GREEN_LANDUSE or t.get("leisure") in GREEN_LEISURE or \
                t.get("natural") in ("wood", "scrub", "grassland", "heath") or t.get("landuse") == "cemetery":
            kind = green
        elif t.get("leisure") in SPORT_LEISURE:
            kind = sport
        elif t.get("natural") == "water" or t.get("landuse") in ("reservoir", "basin") or t.get("waterway") == "riverbank":
            kind = water
        elif t.get("amenity") == "parking" and "building" not in t:
            kind = parking
        if kind is not None:
            for ring in outer_rings(el, proj):
                r = clean_ring(ring)
                if r and near(r) and abs(area(r)) < (2 * H) ** 2 * 1.5:
                    kind.append(r)
        elif t.get("waterway") in ("river", "stream", "canal") and el["type"] == "way":
            pts = line_of(el, proj)
            if len(pts) >= 2 and near(pts):
                roads.append({"l": [[round(x, 1), round(y, 1)] for x, y in simplify(pts, 0.6)],
                              "w": 8 if t["waterway"] != "stream" else 3, "k": "water", "major": 0, "name": ""})

    rnd = random.Random(site["key"])
    bpolys = [b["p"] for b in buildings]

    def free(p, margin=1.5, road_margin=1.2):
        if abs(p[0]) > H - 2 or abs(p[1]) > H - 2:
            return False
        for bp in bpolys:
            if inside(p, bp) or poly_dist(p, bp) < margin:
                return False
        for r in roads:
            if r["k"] == "foot" and road_margin < 1:
                continue
            l = r["l"]
            if any(seg_dist(p, l[i], l[i + 1]) < r["w"] / 2 + road_margin for i in range(len(l) - 1)):
                return False
        return True

    # деревья в зелёных зонах (сетка с разбросом) — кроны в стиле макета
    for g in green:
        xs = [p[0] for p in g]
        ys = [p[1] for p in g]
        step = 11
        x = max(min(xs), -H)
        while x < min(max(xs), H):
            y = max(min(ys), -H)
            while y < min(max(ys), H):
                p = (x + rnd.uniform(-3.5, 3.5), y + rnd.uniform(-3.5, 3.5))
                if inside(p, g) and rnd.random() < 0.7 and free(p, 2.5, 1.5):
                    trees.append([round(p[0], 1), round(p[1], 1), 0])
                y += step
            x += step
    # деревья вдоль улиц
    for r in roads:
        if r["k"] != "car" or r["w"] < 6:
            continue
        l = r["l"]
        for i in range(len(l) - 1):
            (ax, ay), (bx, by) = l[i], l[i + 1]
            L = math.hypot(bx - ax, by - ay)
            if L < 1:
                continue
            nx, ny = -(by - ay) / L, (bx - ax) / L
            off = r["w"] / 2 + 2.6
            s = 6.0
            while s < L:
                for side in (1, -1):
                    p = (ax + (bx - ax) * s / L + nx * off * side, ay + (by - ay) * s / L + ny * off * side)
                    if rnd.random() < 0.8 and free(p, 2.0, 1.0):
                        trees.append([round(p[0], 1), round(p[1], 1), 0])
                s += 13
    if len(trees) > 2600:
        rnd.shuffle(trees)
        trees = trees[:2600]

    containers = place_containers(site, buildings, free, rnd)
    return {
        "key": site["key"], "uni": site["uni"], "title": site["title"], "city": site["city"],
        "address": site["address"], "half": H, "center": [site["lat"], site["lon"]], "note": site.get("note", ""),
        "buildings": buildings, "roads": roads, "green": green, "sport": sport, "water": water,
        "parking": parking, "trees": trees, "containers": containers,
    }


SIDES = [(0, "с восточной стороны"), (90, "с северной стороны"), (180, "с западной стороны"), (270, "с южной стороны")]
MATERIALS = ["Бумага", "Пластик", "Стекло", "Пластик", "Бумага", "Металл"]


def place_containers(site, buildings, free, rnd):
    campus = sorted([b for b in buildings if b.get("campus")], key=lambda b: -abs(area(b["p"])))
    if not campus:
        raise RuntimeError(f"{site['key']}: не найдено ни одного здания вуза — проверьте якоря")
    cands = []
    for bi, b in enumerate(campus):
        poly = b["p"]
        for i in range(len(poly)):
            (ax, ay), (bx, by) = poly[i], poly[(i + 1) % len(poly)]
            L = math.hypot(bx - ax, by - ay)
            if L < 8:
                continue
            nx, ny = (by - ay) / L, -(bx - ax) / L  # наружу для кольца против часовой
            for t in (0.25, 0.5, 0.75):
                p = (ax + (bx - ax) * t + nx * 4.5, ay + (by - ay) * t + ny * 4.5)
                if free(p, 3.0, 1.5):
                    ang = (math.degrees(math.atan2(ny, nx)) + 360) % 360
                    side = min(SIDES, key=lambda s: min(abs(ang - s[0]), 360 - abs(ang - s[0])))[1]
                    cands.append((bi, p, side, L))
    chosen = []
    per_building = {}
    order = sorted(cands, key=lambda c: (per_building.get(c[0], 0), -c[3], rnd.random()))
    while len(chosen) < site["containers"] and order:
        order.sort(key=lambda c: (per_building.get(c[0], 0), -c[3]))
        c = order.pop(0)
        if all(math.dist(c[1], o[1]) > 28 for o in chosen):
            chosen.append(c)
            per_building[c[0]] = per_building.get(c[0], 0) + 1
    out = []
    pattern = [92, 64, 88, 45, 97, 76, 86, 30]  # примерно половина — срочные (≥ 85 %)
    for n, (bi, p, side, _) in enumerate(chosen, 1):
        b = campus[bi]
        dorm = b.get("kind") == "dorm"
        base = pattern[(n - 1 + len(site["key"])) % len(pattern)]
        fill = max(5, min(100, base + rnd.randint(-2, 2) if base < 85 else rnd.randint(base - 1, min(100, base + 2))))
        label = site.get("short_name", b["name"])
        if site.get("house_in_name") and b.get("hn"):
            label += f", д. {b['hn']}"
        out.append({
            "id": f"{site['prefix']}{n}",
            "name": f"{label} — {side}"[:60],
            "material": MATERIALS[(n - 1) % len(MATERIALS)] if not dorm else ["Пластик", "Бумага", "Стекло"][(n - 1) % 3],
            "fill": fill, "mass": rnd.choice([10, 12, 15, 18, 20, 22, 25, 30]),
            "time": rnd.choice([8, 10, 12, 15, 18, 20]),
            "x": round(p[0], 1), "y": round(p[1], 1),
        })
    return out


def depot_of(site):
    """Условная точка выезда машины: ближайшая к главному зданию вуза точка проезда (дороги, не пешеходной)."""
    campus = sorted([b for b in site["buildings"] if b.get("campus")], key=lambda b: -abs(area(b["p"])))
    cx, cy = centroid(campus[0]["p"])
    drive = [r for r in site["roads"] if r.get("k") == "car" and not r.get("major")] or \
        [r for r in site["roads"] if r.get("k") == "car"]
    pts = [p for r in drive for p in r["l"]]
    x, y = min(pts, key=lambda p: math.hypot(p[0] - cx, p[1] - cy)) if pts else (cx, cy)
    return {"x": round(x, 1), "y": round(y, 1), "name": f"Выезд: {site.get('short_name') or campus[0]['name']} (условная точка)"}


def _shift(site, ox, oy):
    mv = lambda pts: [[round(x + ox, 1), round(y + oy, 1)] for x, y in pts]  # noqa: E731
    for b in site["buildings"]:
        b["p"] = mv(b["p"])
    for r in site["roads"]:
        r["l"] = mv(r["l"])
    for k in ("green", "sport", "water", "parking"):
        site[k] = [mv(p) for p in site[k]]
    site["trees"] = [[round(t[0] + ox, 1), round(t[1] + oy, 1), t[2]] for t in site["trees"]]
    for c in site["containers"]:
        c["x"], c["y"] = round(c["x"] + ox, 1), round(c["y"] + oy, 1)


def combine(cfg, by_key):
    """Ставит части вуза на одну подложку (см. COMBINE)."""
    A, B = (json.loads(json.dumps(by_key[k])) for k in cfg["parts"])
    bx, by = projector(*A["center"])(*B["center"])
    dist = math.hypot(bx, by)
    ux, uy = bx / dist, by / dist
    HA, HB = A["half"], B["half"]
    if cfg["mode"] == "islands":
        k = max(abs(ux), abs(uy))
        D = (HA + HB + cfg.get("gap", 150)) / k
        ox, oy = ux * D, uy * D
    else:
        ox, oy = bx, by
    _shift(B, ox, oy)
    if cfg["mode"] == "real":  # в зоне стыка оставляем данные первой части
        inA = lambda p: abs(p[0]) <= HA and abs(p[1]) <= HA  # noqa: E731
        B["buildings"] = [b for b in B["buildings"] if b.get("campus") or not inA(centroid(b["p"]))]
        for key in ("green", "sport", "water", "parking"):
            B[key] = [p for p in B[key] if not inA(centroid(p))]
        B["trees"] = [t for t in B["trees"] if not inA(t)]
    k = max(abs(ux), abs(uy))
    a = [ux * HA / k, uy * HA / k]
    b = [ox - ux * HB / k, oy - uy * HB / k]
    if cfg["mode"] == "real":  # линия от корпуса до жилья
        ca = [centroid(x["p"]) for x in A["buildings"] if x.get("campus")]
        cb = [centroid(x["p"]) for x in B["buildings"] if x.get("campus")]
        a = list(ca[0]) if ca else [0, 0]
        b = list(min(cb, key=lambda p: math.dist(p, a))) if cb else [ox, oy]
    km = f"{dist / 1000:.1f}".replace(".", ",")
    m = int(round(dist / 50.0) * 50)
    labels = cfg.get("labels", [None, None])
    tiles = [{"c": [0, 0], "h": HA, "label": labels[0]}, {"c": [round(ox, 1), round(oy, 1)], "h": HB, "label": labels[1]}]
    xs = [t["c"][0] + s * t["h"] for t in tiles for s in (-1, 1)]
    ys = [t["c"][1] + s * t["h"] for t in tiles for s in (-1, 1)]
    return {
        "key": cfg["key"], "uni": cfg["uni"], "title": cfg["title"], "city": cfg["city"], "address": cfg["address"],
        "center": A["center"], "half": max(max(xs) - min(xs), max(ys) - min(ys)) / 2,
        "bounds": [min(xs), min(ys), max(xs), max(ys)], "tiles": tiles,
        "link": {"a": [round(a[0], 1), round(a[1], 1)], "b": [round(b[0], 1), round(b[1], 1)],
                 "kind": "road" if cfg["mode"] == "islands" else "walk",
                 "label": cfg["link"].format(km=km, m=m)},
        "true_distance_m": round(dist),
        "note": cfg["note"].format(km=km, m=m) + " " + A["note"] + " " + B["note"],
        "parts": cfg["parts"], "depot": A["depot"],
        **{k: A[k] + B[k] for k in ("buildings", "roads", "green", "sport", "water", "parking", "trees", "containers")},
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--offline", action="store_true", help="не скачивать, взять runtime/osm/*.json")
    ap.add_argument("--refresh", action="store_true", help="скачать заново даже то, что уже скачано")
    args = ap.parse_args()
    os.makedirs(RAW, exist_ok=True)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    sites = []
    for s in SITES:
        path = os.path.join(RAW, s.get("raw", s["key"]) + ".json")
        if args.offline or (os.path.exists(path) and not args.refresh):
            with open(path, encoding="utf-8") as f:
                raw = json.load(f)
        else:
            print(f"Скачиваю {s['title']}…")
            raw = fetch(s)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(raw, f, ensure_ascii=False)
            time.sleep(2)
        site = build_site(s, raw)
        sites.append(site)
        print(f"  {s['key']}: зданий {len(site['buildings'])} (вуза {sum(1 for b in site['buildings'] if b.get('campus'))}), "
              f"дорог {len(site['roads'])}, зелени {len(site['green'])}, деревьев {len(site['trees'])}, "
              f"контейнеров {len(site['containers'])}")
    by_key = {s["key"]: s for s in sites}
    for s in sites:
        s["depot"] = depot_of(s)
        s["tiles"] = [{"c": [0, 0], "h": s["half"], "label": None}]
        s["bounds"] = [-s["half"], -s["half"], s["half"], s["half"]]
    merged = {cfg["key"]: combine(cfg, by_key) for cfg in COMBINE}
    used = {p for cfg in COMBINE for p in cfg["parts"]}
    final = []
    for s in sites:  # объединённая карта встаёт на место своей первой части
        for cfg in COMBINE:
            if s["key"] == cfg["parts"][0]:
                final.append(merged[cfg["key"]])
        if s["key"] not in used:
            final.append(s)
    for s in final:
        if "link" in s:
            print(f"  объединено {s['key']}: {' + '.join(s['parts'])}, на самом деле {s['true_distance_m']} м — {s['link']['label']}")
    out = {"attribution": "© участники OpenStreetMap, ODbL. Контейнеры и их данные — учебные.",
           "generated": time.strftime("%Y-%m-%d"), "sites": final}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Карта: {os.path.relpath(OUT, ROOT)} ({os.path.getsize(OUT) // 1024} КБ)")

    for sh in SHIFTS:
        # в смене — настоящие координаты (метры от первой части), без сжатия расстояния, как на карте
        first = by_key[sh["sites"][0]]
        pts = []
        for key in sh["sites"]:
            ox, oy = projector(*first["center"])(*by_key[key]["center"])
            for c in by_key[key]["containers"]:
                p = {k: c[k] for k in ("id", "name", "material", "fill", "mass", "time")}
                p["x"], p["y"] = round(c["x"] + ox, 1), round(c["y"] + oy, 1)
                pts.append(p)
        doc = {"title": sh["title"], "map": sh["map"], "depot": first["depot"], "points": pts,
               "vehicles": sh["vehicles"], "done": []}
        path = os.path.join(ROOT, "data", sh["file"])
        with open(path, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, indent=2)
        print(f"Смена: data/{sh['file']} — {len(pts)} контейнеров")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
