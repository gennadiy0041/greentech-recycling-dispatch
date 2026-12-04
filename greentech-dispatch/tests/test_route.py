"""Порядок объезда (route.py) и его место в плане.
Запуск: python -m unittest discover -s tests -v"""
import itertools
import json
import os
import random
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
import planner  # noqa: E402
import route  # noqa: E402


def load(name):
    with open(os.path.join(ROOT, "data", name), encoding="utf-8") as f:
        return json.load(f)


def brute(stops, coords, depot, start, urgent_first):
    best = None
    for perm in itertools.permutations([s["point"] for s in stops]):
        if urgent_first:
            flags = [next(s for s in stops if s["point"] == p)["fill"] >= 85 for p in perm]
            if any(not a and b for a, b in zip(flags, flags[1:])):
                continue
        L = route._tour_len(list(perm), coords, depot, start)
        if best is None or L < best - 1e-9:
            best = L
    return best


class RouteSolver(unittest.TestCase):
    def test_exact_matches_brute_force(self):
        rnd = random.Random(7)
        for case in range(40):
            n = rnd.randint(1, 7)
            stops = [{"point": f"P{i}", "fill": rnd.choice([20, 50, 70, 86, 95])} for i in range(n)]
            coords = {s["point"]: (rnd.uniform(-300, 300), rnd.uniform(-300, 300)) for s in stops}
            depot = (rnd.uniform(-50, 50), rnd.uniform(-50, 50))
            start_id = rnd.choice([None, None, "X"])
            if start_id:
                coords["X"] = (rnd.uniform(-300, 300), rnd.uniform(-300, 300))
            start = coords[start_id] if start_id else depot
            r = route.route_for(stops, coords, depot, start_id)
            self.assertTrue(r["geo"])
            self.assertEqual(sorted(r["order"]), sorted(s["point"] for s in stops))
            got = route._tour_len(r["order"], coords, depot, start)
            short = brute(stops, coords, depot, start, False)
            self.assertAlmostEqual(r["shortest_m"], route._m(short), delta=10, msg=f"case {case}")
            if r["strategy"] == "urgent_first":
                self.assertAlmostEqual(got, brute(stops, coords, depot, start, True), delta=1e-6)
                self.assertLessEqual(got, short * (1 + route.URGENT_EXTRA_SHARE) + route.URGENT_EXTRA_M + 1e-6)
                flags = [next(s for s in stops if s["point"] == p)["fill"] >= 85 for p in r["order"]]
                self.assertEqual(flags, sorted(flags, reverse=True), "срочные идут первыми")
            else:
                self.assertAlmostEqual(got, short, delta=1e-6)

    def test_urgent_first_dropped_when_detour_is_big(self):
        # квадрат: срочный в дальнем углу; «сначала срочный» — по диагонали туда и обратно, +21 %
        stops = [{"point": "A", "fill": 30}, {"point": "U", "fill": 95}, {"point": "B", "fill": 40}]
        coords = {"A": (0, 1000), "U": (1000, 1000), "B": (1000, 0)}
        r = route.route_for(stops, coords, (0, 0))
        self.assertEqual(r["strategy"], "shortest")
        self.assertEqual(r["order"][1], "U")
        self.assertTrue(any("длиннее" in w for w in r["why"]))

    def test_greedy_fallback_for_many_stops(self):
        rnd = random.Random(3)
        stops = [{"point": f"P{i}", "fill": rnd.choice([30, 90])} for i in range(15)]
        coords = {s["point"]: (rnd.uniform(-500, 500), rnd.uniform(-500, 500)) for s in stops}
        r = route.route_for(stops, coords, (0, 0))
        self.assertEqual(sorted(r["order"]), sorted(coords))
        self.assertLessEqual(r["length_m"], r["naive_m"] + 10)

    def test_without_coordinates_by_fill(self):
        stops = [{"point": "B", "fill": 60}, {"point": "A", "fill": 90}, {"point": "C", "fill": 99}, {"point": "D", "fill": 60}]
        r = route.route_for(stops, {}, None)
        self.assertEqual(r["order"], ["C", "A", "B", "D"])
        self.assertFalse(r["geo"])
        self.assertEqual(route.route_for([], {}, None)["order"], [])


class RouteInPlan(unittest.TestCase):
    def test_campus_shifts_have_geo_routes(self):
        for name in ("shift_kbtu.json", "shift_uib.json", "shift_aitu.json"):
            st = load(name)
            self.assertIn("depot", st)
            r = planner.build_plan(st)
            self.assertTrue(r["ok"])
            for v in r["vehicles"]:
                ro = v["route"]
                self.assertEqual(sorted(ro["order"]), sorted(p["point"] for p in v["planned"]), name)
                if ro["order"]:
                    self.assertTrue(ro["geo"])
                    self.assertLessEqual(ro["length_m"], ro["naive_m"] + 10)
                    self.assertEqual(len(ro["legs"]), len(ro["order"]) + 1)
                    self.assertTrue(ro["why"])

    def test_kbtu_uses_true_distance(self):
        # в смене — настоящие координаты: Тастак примерно в 4,9 км, а не сжатый «остров» карты
        st = load("shift_kbtu.json")
        kd = [p for p in st["points"] if p["id"].startswith("KD")]
        self.assertTrue(all(-5300 < p["x"] < -4500 for p in kd))
        r = planner.build_plan(st)
        tastak = [v for v in r["vehicles"] if v["route"]["order"] and v["route"]["order"][0].startswith("KD")]
        self.assertTrue(tastak and tastak[0]["route"]["length_m"] > 9000)

    def test_route_restarts_from_last_collected(self):
        st = load("shift_kbtu.json")
        r = planner.build_plan(st)
        v = r["vehicles"][0]
        first = v["route"]["order"][0]
        p = next(x for x in st["points"] if x["id"] == first)
        st["done"] = [{"point": first, "vehicle": v["id"], "mass": p["mass"], "time": p["time"], "fill": p["fill"]}]
        r2 = planner.build_plan(st)
        ro = r2["vehicles"][0]["route"]
        self.assertEqual(ro["start"], first)
        self.assertNotIn(first, ro["order"])
        self.assertEqual(ro["legs"][0]["from"], first)

    def test_coordinates_do_not_change_selection(self):
        st = load("shift_kbtu.json")
        bare = json.loads(json.dumps(st))
        for p in bare["points"]:
            p.pop("x"), p.pop("y")
        bare.pop("depot")
        a, b = planner.build_plan(st), planner.build_plan(bare)
        self.assertEqual([[p["point"] for p in v["planned"]] for v in a["vehicles"]],
                         [[p["point"] for p in v["planned"]] for v in b["vehicles"]])
        self.assertTrue(all(not v["route"]["geo"] for v in b["vehicles"]))

    def test_bad_coordinates_are_ignored(self):
        st = load("shift_uib.json")
        st["points"][0]["x"] = "abc"
        st["depot"] = {"x": float("nan"), "y": 0}
        r = planner.build_plan(st)
        self.assertTrue(r["ok"])
        self.assertTrue(all(not v["route"]["geo"] for v in r["vehicles"]))

    def test_task_presets_still_route_by_fill(self):
        r = planner.build_plan(load("shift_two_vehicles.json"))
        self.assertTrue(r["ok"])
        for v in r["vehicles"]:
            fills = [next(p for p in v["planned"] if p["point"] == i)["fill"] for i in v["route"]["order"]]
            self.assertEqual(fills, sorted(fills, reverse=True))


if __name__ == "__main__":
    unittest.main()
