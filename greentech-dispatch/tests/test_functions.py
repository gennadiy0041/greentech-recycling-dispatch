"""Проверки четырёх обязательных функций (стр. 11): ввод, расчёт, рабочий экран, пересчёт.
Запуск: python -m unittest discover -s tests -v"""
import itertools
import os
import random
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
sys.path.insert(0, os.path.join(ROOT, "experiments"))
import planner  # noqa: E402
import reference_bruteforce as ref  # noqa: E402


def P(pid, fill, mass, time):
    return {"id": pid, "name": "", "material": "", "fill": fill, "mass": mass, "time": time}


def V(vid, m, t):
    return {"id": vid, "mass_limit": m, "time_limit": t}


def plan(points, vehicles, done=(), mode="C"):
    return planner.build_plan({"points": points, "vehicles": vehicles, "done": list(done)}, mode)


def ids(r, i=0):
    return [p["point"] for p in r["vehicles"][i]["planned"]]


def fields(r):
    return {e["field"]: e["message"] for e in r["errors"]}


# ------------------------------------------------------------------------------------- 1. Ввод
class InputValidation(unittest.TestCase):
    def test_duplicate_id_case_and_spaces(self):
        r = plan([P("A", 90, 10, 10), P(" a ", 50, 10, 10)], [V("М1", 50, 50)])
        self.assertIn("points[1].id", fields(r))
        self.assertIn("регистр", fields(r)["points[1].id"])

    def test_empty_and_long_id(self):
        r = plan([P("", 90, 10, 10), P("X" * 21, 50, 10, 10)], [V("М1", 50, 50)])
        self.assertIn("points[0].id", fields(r))
        self.assertIn("points[1].id", fields(r))

    def test_fill_bounds(self):
        for bad in (-0.1, 100.01, 150):
            self.assertIn("points[0].fill", fields(plan([P("A", bad, 10, 10)], [V("М1", 50, 50)])))
        for ok in (0, 85, 100):
            self.assertTrue(plan([P("A", ok, 10, 10)], [V("М1", 50, 50)])["ok"])

    def test_non_positive_mass_time(self):
        for k in ("mass", "time"):
            for bad in (0, -1):
                p = P("A", 90, 10, 10)
                p[k] = bad
                f = fields(plan([p], [V("М1", 50, 50)]))
                self.assertIn(f"points[0].{k}", f)
                self.assertIn("больше 0", f[f"points[0].{k}"])

    def test_text_and_empty_numbers(self):
        f = fields(plan([P("A", "много", None, "")], [V("М1", 50, 50)]))
        self.assertIn("не число", f["points[0].fill"])
        self.assertIn("не заполнено", f["points[0].mass"])
        self.assertIn("не заполнено", f["points[0].time"])

    def test_bool_and_inf_rejected(self):
        f = fields(plan([P("A", True, float("inf"), 10)], [V("М1", 50, 50)]))
        self.assertIn("points[0].fill", f)
        self.assertIn("points[0].mass", f)

    def test_vehicle_limits(self):
        f = fields(plan([P("A", 90, 10, 10)], [V("М1", -1, "x")]))
        self.assertIn("vehicles[0].mass_limit", f)
        self.assertIn("vehicles[0].time_limit", f)
        self.assertTrue(plan([P("A", 90, 10, 10)], [V("М1", 0, 0)])["ok"])  # ноль допустим: просто пустой план

    def test_done_must_reference_existing_point(self):
        r = plan([P("A", 90, 10, 10)], [V("М1", 50, 50)],
                 [{"point": "Z", "vehicle": "М1", "mass": 5, "time": 5, "fill": 90}])
        self.assertFalse(r["ok"])
        self.assertTrue(any("такой точки нет" in e["message"] for e in r["errors"]))

    def test_all_errors_reported_at_once(self):
        r = plan([P("A", 120, 0, -5), P("A", 50, 10, 10)], [V("М1", 50, 50)])
        self.assertEqual(len(r["errors"]), 4)


class FileImport(unittest.TestCase):
    def test_csv_semicolon_decimal_comma_units(self):
        text = "﻿ID;Название;Материал;Заполнение, %;Партия, кг;Заезд, мин\nA;Корпус 1;Бумага;90%;30,5 кг;15\nB;Столовая;Пластик;95;20;20 мин\n"
        r = planner.parse_shift_file(text, "s.csv")
        self.assertTrue(r["ok"])
        self.assertEqual(r["points"][0], {"id": "A", "name": "Корпус 1", "material": "Бумага",
                                          "fill": 90.0, "mass": 30.5, "time": 15.0})
        self.assertEqual(r["points"][1]["time"], 20.0)

    def test_csv_comma_english_headers(self):
        r = planner.parse_shift_file("id,name,material,fill,mass,time\nA,x,y,90,30,15\n", "s.csv")
        self.assertTrue(r["ok"])
        self.assertEqual(r["points"][0]["mass"], 30.0)

    def test_csv_bad_value_kept_for_field_highlight(self):
        r = planner.parse_shift_file("id;fill;mass;time\nA;девяносто;30;15\n", "s.csv")
        self.assertTrue(r["ok"])
        st = {"points": r["points"], "vehicles": [V("М1", 50, 35)], "done": []}
        self.assertIn("points[0].fill", fields(planner.build_plan(st)))

    def test_csv_missing_columns(self):
        r = planner.parse_shift_file("id;name;mass\nA;x;3\n", "s.csv")
        self.assertFalse(r["ok"])
        self.assertIn("заполнение", r["errors"][0]["message"])

    def test_json_with_vehicles(self):
        r = planner.parse_shift_file('{"points":[{"id":"A","fill":90,"mass":30,"time":15}],'
                                     '"vehicles":[{"id":"М1","mass_limit":50,"time_limit":35}]}', "s.json")
        self.assertTrue(r["ok"])
        self.assertEqual(r["vehicles"][0]["mass_limit"], 50)

    def test_broken_json_and_empty(self):
        self.assertFalse(planner.parse_shift_file('{"points": [', "s.json")["ok"])
        self.assertFalse(planner.parse_shift_file("   ", "s.csv")["ok"])

    def test_repo_example_csv(self):
        with open(os.path.join(ROOT, "data", "example_shift.csv"), encoding="utf-8-sig") as f:
            r = planner.parse_shift_file(f.read(), "example_shift.csv")
        self.assertTrue(r["ok"])
        st = {"points": r["points"], "vehicles": [V("М1", 50, 35)], "done": []}
        self.assertEqual(ids(planner.build_plan(st)), ["A", "B"])


# ------------------------------------------------------------------------------------ 2. Расчёт
class Calculation(unittest.TestCase):
    def test_priority_urgent_over_mass(self):
        # два срочных по 5 кг важнее одного несрочного на 40 кг
        r = plan([P("A", 90, 5, 5), P("B", 90, 5, 5), P("C", 10, 40, 5)], [V("М1", 40, 10)])
        self.assertEqual(ids(r), ["A", "B"])

    def test_priority_mass_over_time(self):
        r = plan([P("A", 90, 10, 5), P("B", 90, 12, 30)], [V("М1", 50, 30)])
        self.assertEqual(ids(r), ["B"])

    def test_priority_time_on_equal_mass(self):
        r = plan([P("A", 90, 10, 20), P("B", 90, 10, 10)], [V("М1", 50, 20)])
        self.assertEqual(ids(r), ["B"])

    def test_alphabetical_on_full_tie(self):
        r = plan([P("D", 90, 10, 10), P("B", 90, 10, 10), P("C", 90, 10, 10)], [V("М1", 20, 20)])
        self.assertEqual(ids(r), ["B", "C"])

    def test_alphabetical_list_not_set_size(self):
        # A+D против B+C: одинаковые срочные, масса и время -> список A,D раньше B,C
        r = plan([P("A", 90, 5, 5), P("B", 90, 6, 6), P("C", 90, 4, 4), P("D", 90, 5, 5)], [V("М1", 10, 10)])
        self.assertEqual(ids(r), ["A", "D"])

    def test_natural_id_order(self):
        r = plan([P("P10", 90, 10, 10), P("P2", 90, 10, 10)], [V("М1", 10, 10)])
        self.assertEqual(ids(r), ["P2"])

    def test_float_sums_exact_limit(self):
        r = plan([P("A", 90, 0.1, 1), P("B", 90, 0.2, 1)], [V("М1", 0.3, 2)])
        self.assertEqual(ids(r), ["A", "B"])
        self.assertEqual(r["fleet"]["mass"], 0.3)

    def test_each_container_once_two_vehicles(self):
        r = plan([P("A", 90, 10, 10)], [V("М1", 50, 50), V("М2", 50, 50)])
        self.assertEqual(ids(r, 0) + ids(r, 1), ["A"])

    def test_random_vs_bruteforce(self):
        """300 случайных смен: C совпадает с независимым перебором; для 1 машины — и по ID."""
        rnd = random.Random(2026)
        for case in range(300):
            n = rnd.randint(0, 7)
            pts = [P(chr(65 + i), rnd.choice([50, 70, 84.9, 85, 90, 100]), rnd.randint(1, 30), rnd.randint(1, 25))
                   for i in range(n)]
            nv = 1 + case % 2
            vs = [V(f"М{j + 1}", rnd.randint(0, 60), rnd.randint(0, 45)) for j in range(nv)]
            st = planner.normalize({"points": pts, "vehicles": vs, "done": []})
            asg, _ = planner.assign_joint(st)
            self.assertEqual(ref.check_plan(st, asg), [], case)
            exp = ref.solve(st)
            self.assertEqual(ref.totals(st, asg), (exp["urgent"], exp["mass"], exp["time"]), case)
            if nv == 1:
                best = None
                for k in range(n + 1):
                    for comb in itertools.combinations(sorted(p["id"] for p in pts), k):
                        sel = [p for p in pts if p["id"] in comb]
                        if sum(p["mass"] for p in sel) <= vs[0]["mass_limit"] and sum(p["time"] for p in sel) <= vs[0]["time_limit"]:
                            key = (-sum(p["fill"] >= 85 for p in sel), -sum(p["mass"] for p in sel),
                                   sum(p["time"] for p in sel), list(comb))
                            best = key if best is None or key < best else best
                self.assertEqual(asg["М1"], best[3], case)


# ------------------------------------------------------------------------------- 3. Рабочий экран
class WorkScreen(unittest.TestCase):
    def test_totals_remaining_and_formulas(self):
        r = plan([P("A", 90, 30, 15), P("B", 95, 20, 20), P("C", 88, 25, 15), P("D", 60, 10, 10)],
                 [V("М1", 30, 20), V("М2", 45, 35)])
        v1, v2 = r["vehicles"]
        self.assertEqual((v1["mass_total"], v1["time_total"], v1["rem_mass"], v1["rem_time"]), (30, 15, 0, 5))
        self.assertEqual((v2["mass_total"], v2["time_total"], v2["rem_mass"], v2["rem_time"]), (45, 35, 0, 0))
        self.assertEqual(v2["mass_formula"], "B 20 + C 25 = 45 кг")
        self.assertEqual(r["fleet"]["mass_formula"], "A 30 + B 20 + C 25 = 75 кг")
        self.assertEqual([p["point"] for p in r["postponed"]], ["D"])

    def test_postponed_urgent_first_with_both_vehicle_reasons(self):
        r = plan([P("A", 10, 5, 5), P("Z", 99, 100, 5)], [V("М1", 50, 50), V("М2", 60, 50)])
        self.assertEqual(r["postponed"][0]["point"], "Z")
        self.assertEqual(r["postponed_urgent"], 1)
        texts = [x["text"] for x in r["postponed"][0]["reasons"]]
        self.assertEqual(len(texts), 2)
        self.assertTrue(all("не помещается даже в пустую машину" in t for t in texts))

    def test_time_only_reason(self):
        r = plan([P("A", 90, 10, 30), P("B", 90, 10, 10)], [V("М1", 100, 35)])
        a = next(p for p in r["postponed"] if p["point"] == "A")
        self.assertEqual(a["reasons"][0]["limits"], ["time"])
        self.assertNotIn("масса", a["reasons"][0]["text"])


# ------------------------------------------------------------------------------------ 4. Пересчёт
class Recalculation(unittest.TestCase):
    PTS = [P("A", 90, 30, 15), P("B", 95, 20, 20), P("C", 88, 25, 15), P("D", 60, 10, 10)]

    def test_empty_plan_reasons_per_limit(self):
        r = plan(self.PTS, [V("М1", 50, 9)])
        self.assertTrue(r["empty"])
        self.assertTrue(any("контейнеру D, 10 мин" in x and "только 9 мин" in x for x in r["explanation"]))
        r = plan(self.PTS, [V("М1", 5, 100)])
        self.assertTrue(any("— D, 10 кг" in x and "только 5 кг" in x for x in r["explanation"]))

    def test_empty_plan_both_individually_ok_but_not_together(self):
        r = plan([P("A", 90, 10, 50), P("B", 90, 50, 10)], [V("М1", 20, 20)])
        self.assertTrue(r["empty"])
        self.assertTrue(any("одновременно" in x for x in r["explanation"]))

    def test_no_points_and_all_done(self):
        r = plan([], [V("М1", 50, 35)])
        self.assertTrue(r["ok"] and r["empty"])
        self.assertIn("нет ни одного контейнера", r["explanation"][0])
        done = [{"point": "A", "vehicle": "М1", "mass": 30, "time": 15, "fill": 90}]
        r = plan([P("A", 90, 30, 15)], [V("М1", 50, 35)], done)
        self.assertIn("Все контейнеры уже забраны", r["explanation"][0])

    def test_overrun_time_blocks_vehicle(self):
        done = [{"point": "A", "vehicle": "М1", "mass": 30, "time": 15, "fill": 90}]
        r = plan(self.PTS, [V("М1", 50, 10)], done)
        v = r["vehicles"][0]
        self.assertEqual((v["over_time"], v["blocked"]), (5, True))
        self.assertEqual(ids(r), [])
        self.assertTrue(any("превышают" in x["text"] for p in r["postponed"] for x in p["reasons"]))

    def test_done_snapshot_used_not_current_values(self):
        # после отметки показания точки изменились — в расчёте остаются фактические 30 кг / 15 мин
        pts = [P("A", 90, 99, 99)] + self.PTS[1:]
        done = [{"point": "A", "vehicle": "М1", "mass": 30, "time": 15, "fill": 90}]
        r = plan(pts, [V("М1", 50, 30)], done)
        self.assertEqual((r["vehicles"][0]["mass_total"], r["vehicles"][0]["time_total"]), (40, 25))

    def test_conditions_returned_with_result(self):
        r = plan(self.PTS, [V("М1", 50, 35)])
        self.assertEqual(r["conditions"]["vehicles"][0]["time_limit"], 35)
        self.assertEqual(len(r["conditions"]["points"]), 4)


if __name__ == "__main__":
    unittest.main()
