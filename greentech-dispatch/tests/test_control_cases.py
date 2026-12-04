"""Контрольные прогоны из задания (стр. 11–14). Запуск: python -m unittest discover -s tests -v"""
import copy
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
import planner  # noqa: E402


def load(name):
    with open(os.path.join(ROOT, "data", name), encoding="utf-8") as f:
        d = json.load(f)
    return {k: d[k] for k in ("points", "vehicles", "done")}


def planned(r, i=0):
    return [p["point"] for p in r["vehicles"][i]["planned"]]


def mark_done(state, point_id, vehicle_id):
    p = next(p for p in state["points"] if p["id"] == point_id)
    state["done"].append({"point": point_id, "vehicle": vehicle_id, "mass": p["mass"],
                          "time": p["time"], "fill": p["fill"]})


class OneVehicle(unittest.TestCase):
    def setUp(self):
        self.s = load("shift_one_vehicle.json")

    def test_50kg_35min(self):
        r = planner.build_plan(self.s)
        self.assertEqual(planned(r), ["A", "B"])
        self.assertEqual((r["fleet"]["urgent"], r["fleet"]["mass"], r["fleet"]["time"]), (2, 50, 35))
        c = next(p for p in r["postponed"] if p["point"] == "C")
        self.assertTrue(c["urgent"])
        self.assertIn("50 + 25 = 75 кг > лимита 50 (+25 кг)", c["reasons"][0]["text"])
        self.assertIn("35 + 15 = 50 мин > лимита 35 (+15 мин)", c["reasons"][0]["text"])
        self.assertEqual(c["reasons"][0]["limits"], ["mass", "time"])
        self.assertEqual(r["fleet"]["mass_formula"], "A 30 + B 20 = 50 кг")

    def test_30min(self):
        self.s["vehicles"][0]["time_limit"] = 30
        r = planner.build_plan(self.s)
        self.assertEqual(planned(r), ["A", "D"])
        self.assertEqual((r["fleet"]["urgent"], r["fleet"]["mass"], r["fleet"]["time"]), (1, 40, 25))
        # A+C превышает лимит массы: 55 > 50
        c = next(p for p in r["postponed"] if p["point"] == "C")
        # к плану A+D (40 кг, 25 мин): 40 + 25 = 65 > 50 кг и 25 + 15 = 40 > 30 мин
        self.assertEqual(c["reasons"][0]["limits"], ["mass", "time"])
        # вариант A+C (55 кг) отброшен по массе: в плане его нет, хотя по времени 30 мин он проходит
        self.assertNotEqual(planned(r), ["A", "C"])

    def test_9min_empty(self):
        self.s["vehicles"][0]["time_limit"] = 9
        r = planner.build_plan(self.s)
        self.assertEqual(planned(r), [])
        self.assertEqual((r["fleet"]["urgent"], r["fleet"]["mass"], r["fleet"]["time"]), (0, 0, 0))
        self.assertTrue(any("новых поездок нет" in x for x in r["explanation"]))

    def test_replan_after_A(self):
        mark_done(self.s, "A", "М1")
        self.s["vehicles"][0]["time_limit"] = 30
        r = planner.build_plan(self.s)
        v = r["vehicles"][0]
        self.assertEqual((v["mass_limit"] - v["mass_done"], v["time_limit"] - v["time_done"]), (20, 15))
        self.assertEqual(planned(r), ["D"])
        self.assertEqual((v["mass_total"], v["time_total"]), (40, 25))
        self.s["vehicles"][0]["mass_limit"] = 25
        r = planner.build_plan(self.s)
        v = r["vehicles"][0]
        self.assertEqual(v["over_mass"], 5)
        self.assertTrue(v["blocked"])
        self.assertEqual(planned(r), [])
        self.assertEqual([d["point"] for d in v["done"]], ["A"])

    def test_comparison_45_35(self):
        self.s["vehicles"][0].update(mass_limit=45, time_limit=35)
        a = planner.build_plan(self.s, "A")
        c = planner.build_plan(self.s, "C")
        self.assertEqual((planned(a), a["fleet"]["urgent"]), (["A", "D"], 1))
        self.assertEqual((planned(c), c["fleet"]["urgent"]), (["B", "C"], 2))

    def test_comparison_equal(self):
        # 50/35: базовый A,B,C,D берёт A, затем B — совпадает с оптимумом
        a = planner.build_plan(self.s, "A")
        c = planner.build_plan(self.s, "C")
        self.assertEqual(planned(a), planned(c))


class TwoVehicles(unittest.TestCase):
    def setUp(self):
        self.s = load("shift_two_vehicles.json")

    def test_joint(self):
        r = planner.build_plan(self.s)
        self.assertEqual(planned(r, 0), ["A"])
        self.assertEqual(planned(r, 1), ["B", "C"])
        self.assertEqual((r["fleet"]["urgent"], r["fleet"]["mass"]), (3, 75))
        self.assertEqual((r["vehicles"][0]["mass_total"], r["vehicles"][0]["time_total"]), (30, 15))
        self.assertEqual((r["vehicles"][1]["mass_total"], r["vehicles"][1]["time_total"]), (45, 35))

    def test_breakdown(self):
        """Защита: М1 уже забрала A, лимит М2 35 -> 25 мин. М2: C+D, парк 65 кг."""
        mark_done(self.s, "A", "М1")
        self.s["vehicles"][1]["time_limit"] = 25
        r = planner.build_plan(self.s)
        self.assertEqual([d["point"] for d in r["vehicles"][0]["done"]], ["A"])
        self.assertEqual(r["vehicles"][0]["rem_mass"], 0)
        self.assertEqual(planned(r, 1), ["C", "D"])
        self.assertEqual((r["vehicles"][1]["mass_total"], r["vehicles"][1]["time_total"]), (35, 25))
        self.assertEqual((r["fleet"]["urgent"], r["fleet"]["mass"]), (2, 65))

    def test_no_duplicates_and_limits_all_modes(self):
        for m in "ABC":
            r = planner.build_plan(self.s, m)
            ids = [p["point"] for v in r["vehicles"] for p in v["planned"]]
            self.assertEqual(len(ids), len(set(ids)), m)
            for v in r["vehicles"]:
                self.assertLessEqual(v["mass_total"], v["mass_limit"])
                self.assertLessEqual(v["time_total"], v["time_limit"])


class Validation(unittest.TestCase):
    def test_errors(self):
        s = load("shift_one_vehicle.json")
        s["points"][1]["id"] = "A"
        s["points"][2]["fill"] = 120
        s["points"][3]["mass"] = 0
        s["points"][0]["time"] = -5
        r = planner.build_plan(s)
        self.assertFalse(r["ok"])
        fields = {e["field"] for e in r["errors"]}
        self.assertTrue({"points[1].id", "points[2].fill", "points[3].mass", "points[0].time"} <= fields)

    def test_fill_bounds_ok(self):
        s = load("shift_one_vehicle.json")
        s["points"][0]["fill"] = 85
        s["points"][3]["fill"] = 0
        self.assertTrue(planner.build_plan(s)["ok"])
        self.assertTrue(planner.is_urgent(85))
        self.assertFalse(planner.is_urgent(84.9))


if __name__ == "__main__":
    unittest.main()
