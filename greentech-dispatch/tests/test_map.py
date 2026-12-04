"""Демо-карта кампусов: данные карты, контейнеры и готовые смены вузов.
Запуск: python -m unittest discover -s tests -v"""
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import planner  # noqa: E402
import server  # noqa: E402
from build_campus_map import inside, poly_dist  # noqa: E402

with open(os.path.join(ROOT, "data", "map", "campus_map.json"), encoding="utf-8") as f:
    MAP = json.load(f)
SITES = {s["key"]: s for s in MAP["sites"]}


class CampusMap(unittest.TestCase):
    def test_all_universities_present(self):
        self.assertEqual(set(SITES), {"kbtu", "uib", "aitu"})  # по одной карте на вуз
        self.assertIn("OpenStreetMap", MAP["attribution"])
        for s in SITES.values():
            campus = [b for b in s["buildings"] if b.get("campus")]
            self.assertTrue(campus, f"{s['key']}: нет здания вуза")
            self.assertGreater(len(s["buildings"]), 20, f"{s['key']}: слишком мало окружающих зданий")
            self.assertTrue(s["roads"], s["key"])
        # Тастак: 3 общежития + корпус на Аносова, 53А + 3 новых здания на территории вуза (будка охраны — не корпус)
        kbtu = [b for b in SITES["kbtu"]["buildings"] if b.get("campus")]
        self.assertEqual(len(kbtu), 8)  # главный корпус + 7 зданий в Тастаке
        self.assertEqual(sum(1 for b in kbtu if b["name"].startswith("Общежитие")), 3)
        self.assertGreater(sum(1 for b in SITES["aitu"]["buildings"] if b.get("campus")), 30)
        for s in SITES.values():
            self.assertTrue(s["note"], f"{s['key']}: нет пояснения, откуда здания")

    def test_combined_campuses(self):
        k, a = SITES["kbtu"], SITES["aitu"]
        self.assertEqual(len(k["tiles"]), 2)
        self.assertEqual(k["link"]["kind"], "road")
        self.assertTrue(4500 < k["true_distance_m"] < 5500)       # КБТУ: ≈ 4,9 км, на карте сжато
        self.assertIn("4,9 км", k["link"]["label"])
        t0, t1 = k["tiles"]
        self.assertGreater(abs(t1["c"][0]), t0["h"] + t1["h"])     # острова не налезают друг на друга
        self.assertLess(t1["c"][0], 0)                              # Тастак — к западу
        self.assertEqual(a["link"]["kind"], "walk")
        self.assertTrue(700 < a["true_distance_m"] < 950)          # AITU: ≈ 800 м, в настоящем масштабе
        gap = abs(a["tiles"][1]["c"][0]) - a["tiles"][0]["h"] - a["tiles"][1]["h"]
        self.assertLessEqual(gap, 0, "между павильоном C1 и EXPO Residence не должно быть пустой полосы")

    def test_geometry_is_sane(self):
        for s in SITES.values():
            for b in s["buildings"]:
                self.assertGreaterEqual(len(b["p"]), 3)
                self.assertTrue(2 <= b["h"] <= 200, b)

    def test_containers_stand_outside_buildings_near_campus(self):
        ids = []
        for s in SITES.values():
            campus = [b["p"] for b in s["buildings"] if b.get("campus")]
            for c in s["containers"]:
                ids.append(c["id"])
                p = (c["x"], c["y"])
                self.assertTrue(any(abs(p[0] - t["c"][0]) < t["h"] and abs(p[1] - t["c"][1]) < t["h"]
                                    for t in s["tiles"]), f"{c['id']} вне подложки")
                for b in s["buildings"]:
                    self.assertFalse(inside(p, b["p"]), f"{c['id']} стоит внутри здания")
                self.assertLess(min(poly_dist(p, q) for q in campus), 10, f"{c['id']} далеко от здания вуза")
                self.assertTrue(0 <= c["fill"] <= 100 and c["mass"] > 0 and c["time"] > 0)
        self.assertEqual(len(ids), len(set(ids)), "коды контейнеров повторяются")

    def test_shifts_match_map_and_plan(self):
        files = {"shift_kbtu.json": {"kbtu"}, "shift_uib.json": {"uib"}, "shift_aitu.json": {"aitu"}}
        for name, keys in files.items():
            with open(os.path.join(ROOT, "data", name), encoding="utf-8") as f:
                d = json.load(f)
            expect = {c["id"] for k in keys for c in SITES[k]["containers"]}
            self.assertEqual({p["id"] for p in d["points"]}, expect, name)
            self.assertLessEqual(len(d["points"]), 16)  # точный режим C
            r = planner.build_plan(d)
            self.assertTrue(r["ok"], name)
            self.assertTrue(any(v["planned"] for v in r["vehicles"]), name)
        keys = {p["key"] for p in server.presets()}
        self.assertTrue({"shift_kbtu.json", "shift_uib.json", "shift_aitu.json"} <= keys)


if __name__ == "__main__":
    unittest.main()
