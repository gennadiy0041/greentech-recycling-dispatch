"""Сравнительный эксперимент GreenTech (стр. 13–14).

Повторный запуск из корня репозитория:
    python experiments/run_experiment.py

Пишет:
    results/inputs.json      — все 12 входных состояний (то, что получил каждый режим)
    results/reference.json   — отдельные эталоны полного перебора
    results/results.csv      — одна строка = сценарий × режим
    results/report.md        — сводка, разбор проигрыша B и контрольные сравнения стр. 12–13
"""
import copy
import csv
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
sys.path.insert(0, os.path.join(ROOT, "experiments"))
import planner  # noqa: E402
import reference_bruteforce as ref  # noqa: E402

OUT = os.path.join(ROOT, "results")
SCENARIOS = {
    "base": "исходный",
    "m2_minus5": "лимит времени М2 −5 мин",
    "done_first_minus5": "первый заезд плана C выполнен + лимит М2 −5 мин",
}


def mark_done(state, pid, vid):
    p = next(p for p in state["points"] if p["id"] == pid)
    state["done"].append({"point": pid, "vehicle": vid, "mass": p["mass"], "time": p["time"], "fill": p["fill"]})


def build_states(shift):
    base = {"points": shift["points"], "vehicles": shift["vehicles"], "done": []}
    base = planner.normalize(base)
    red = copy.deepcopy(base)
    red["vehicles"][1]["time_limit"] -= 5
    # первый заезд исходного плана C: первая точка М1 по ID, если М1 пуст — первая точка М2
    plan_c, _ = planner.assign_joint(base)
    first = None
    for v in base["vehicles"]:
        if plan_c[v["id"]]:
            first = (plan_c[v["id"]][0], v["id"])
            break
    if first is None:
        raise SystemExit(f"{shift['id']}: план C пуст — заезд нельзя зафиксировать, выберите другую смену")
    fixed = copy.deepcopy(red)
    mark_done(fixed, *first)
    return {"base": base, "m2_minus5": red, "done_first_minus5": fixed}, first


def fmt_asg(asg):
    return "; ".join(f"{v}: {'+'.join(ids) or '—'}" for v, ids in asg.items())


def main():
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(ROOT, "experiments", "shifts.json"), encoding="utf-8") as f:
        shifts = json.load(f)["shifts"]

    inputs, refs, rows = {}, {}, []
    summary = {m: {"optimal": 0, "violations": 0, "runs": 0, "time_ms": 0.0} for m in "ABC"}
    losses = []
    for sh in shifts:
        states, first = build_states(sh)
        for sc, st in states.items():
            key = f"{sh['id']}/{sc}"
            inputs[key] = {"shift": sh["id"], "scenario": SCENARIOS[sc], "state": st,
                           "fixed_visit": list(first) if sc == "done_first_minus5" else None}
            t0 = time.perf_counter()
            r = ref.solve(st)
            refs[key] = dict(r, runtime_ms=round((time.perf_counter() - t0) * 1000, 3))
            expected = (r["urgent"], r["mass"], r["time"])
            for m in "ABC":
                t0 = time.perf_counter()
                asg, _ = planner.MODES[m](st)
                ms = (time.perf_counter() - t0) * 1000
                issues = ref.check_plan(st, asg)
                actual = ref.totals(st, asg)
                optimal = actual == expected and not issues
                s = summary[m]
                s["runs"] += 1
                s["optimal"] += optimal
                s["violations"] += len(issues)
                s["time_ms"] += ms
                rows.append({
                    "scenario": key, "shift": sh["id"], "run": SCENARIOS[sc], "mode": m,
                    "expected_urgent": expected[0], "expected_mass": expected[1], "expected_time": expected[2],
                    "actual_urgent": actual[0], "actual_mass": actual[1], "actual_time": actual[2],
                    "gap_urgent": actual[0] - expected[0], "gap_mass": round(actual[1] - expected[1], 6),
                    "gap_time": round(actual[2] - expected[2], 6),
                    "optimal": "да" if optimal else "нет", "violations": len(issues),
                    "assignment": fmt_asg(asg), "reference_assignment": fmt_asg(r["assignment"]),
                    "runtime_ms": round(ms, 3),
                })
                if m == "B" and not optimal:
                    c_asg, _ = planner.assign_joint(st)
                    c_ids = {i for ids in c_asg.values() for i in ids}
                    b_ids = {i for ids in asg.values() for i in ids}
                    pts = {p["id"]: p for p in st["points"]}
                    lost = sorted(i for i in c_ids - b_ids)
                    losses.append({"scenario": key, "b": fmt_asg(asg), "c": fmt_asg(c_asg),
                                   "b_tot": actual, "c_tot": ref.totals(st, c_asg),
                                   "lost": [(i, pts[i]["fill"], pts[i]["mass"], pts[i]["time"]) for i in lost],
                                   "state": st})

    with open(os.path.join(OUT, "inputs.json"), "w", encoding="utf-8") as f:
        json.dump(inputs, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, "reference.json"), "w", encoding="utf-8") as f:
        json.dump(refs, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, "results.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    controls = control_checks()
    write_report(rows, summary, losses, controls)
    print("Режим | оптимальных из 12 | нарушений | время, мс")
    for m in "ABC":
        s = summary[m]
        print(f"  {m}   | {s['optimal']:>2} / {s['runs']}          | {s['violations']}         | {s['time_ms']:.2f}")
    bad = [c for c in controls if not c["pass"]]
    print(f"Контрольные сравнения стр. 12–13: {len(controls) - len(bad)} / {len(controls)} совпали")
    for c in bad:
        print("  НЕ СОВПАЛО:", c["name"], "| ожидалось:", c["expected"], "| факт:", c["actual"])
    print("Файлы: results/inputs.json, results/reference.json, results/results.csv, results/report.md")
    return 0 if not bad and summary["C"]["optimal"] == summary["C"]["runs"] and summary["C"]["violations"] == 0 else 1


def control_checks():
    """Контрольные сравнения со стр. 12–13, включённые в единый отчёт."""
    def st(points, vehicles, done=()):
        s = planner.normalize({"points": points, "vehicles": vehicles, "done": []})
        for pid, vid in done:
            mark_done(s, pid, vid)
        return s

    with open(os.path.join(ROOT, "data", "shift_one_vehicle.json"), encoding="utf-8") as f:
        pts = json.load(f)["points"]
    out = []

    def add(name, state, mode, expected_asg, expected_tot):
        asg, _ = planner.MODES[mode](state)
        tot = ref.totals(state, asg)
        out.append({"name": name, "mode": mode, "expected": f"{fmt_asg(expected_asg)} → {expected_tot}",
                    "actual": f"{fmt_asg(asg)} → {tot}",
                    "pass": asg == expected_asg and tot == expected_tot and not ref.check_plan(state, asg)})

    one = lambda m, t: [{"id": "М1", "mass_limit": m, "time_limit": t}]
    two = lambda t2: [{"id": "М1", "mass_limit": 30, "time_limit": 20}, {"id": "М2", "mass_limit": 45, "time_limit": t2}]
    add("Стр.12: 1 машина 45 кг/35 мин, базовый A,B,C,D", st(pts, one(45, 35)), "A", {"М1": ["A", "D"]}, (1, 40, 25))
    add("Стр.12: 1 машина 45 кг/35 мин, улучшенный", st(pts, one(45, 35)), "C", {"М1": ["B", "C"]}, (2, 45, 35))
    add("Стр.12: смена, где оба равны (50 кг/35 мин), базовый", st(pts, one(50, 35)), "A", {"М1": ["A", "B"]}, (2, 50, 35))
    add("Стр.12: смена, где оба равны (50 кг/35 мин), улучшенный", st(pts, one(50, 35)), "C", {"М1": ["A", "B"]}, (2, 50, 35))
    add("Стр.13: контрольная смена, совместно", st(pts, two(35)), "C", {"М1": ["A"], "М2": ["B", "C"]}, (3, 75, 50))
    add("Стр.13: поломка — A выполнена М1, М2 25 мин", st(pts, two(25), [("A", "М1")]), "C",
        {"М1": [], "М2": ["C", "D"]}, (2, 65, 40))
    return out


def write_report(rows, summary, losses, controls):
    L = ["# Сравнительный эксперимент: когда раздельное планирование теряет срочную точку", "",
         "Сгенерировано `python experiments/run_experiment.py`. Эталон — независимый полный перебор 3^n "
         "(`experiments/reference_bruteforce.py`, не импортирует планировщик).", "",
         "Режимы: **A** — по порядку ID, первая машина с запасом обоих лимитов; **B** — сначала лучший рейс М2, "
         "затем М1 по остатку; **C** — совместная оптимизация (рабочий режим диспетчерской).", "",
         "## Итог по 12 прогонам (4 смены × 3 сценария)", "",
         "| Режим | Оптимальных из 12 | Нарушений лимитов / повторов | Суммарное время, мс |",
         "|---|---|---|---|"]
    for m in "ABC":
        s = summary[m]
        L.append(f"| {m} | {s['optimal']} | {s['violations']} | {s['time_ms']:.2f} |")
    L += ["", "## Все прогоны", "",
          "| Сценарий | Режим | Эталон (срочн., кг, мин) | Факт | Назначение | Оптимум | Время, мс |",
          "|---|---|---|---|---|---|---|"]
    for r in rows:
        L.append(f"| {r['scenario']} ({r['run']}) | {r['mode']} | {r['expected_urgent']}, {r['expected_mass']}, "
                 f"{r['expected_time']} | {r['actual_urgent']}, {r['actual_mass']}, {r['actual_time']} | "
                 f"{r['assignment']} | {r['optimal']} | {r['runtime_ms']} |")
    L += ["", "## Где раздельный выбор (B) проиграл", ""]
    if not losses:
        L.append("Проигрышей B не найдено.")
    for x in losses:
        lost = ", ".join(f"{i} ({f:g} %, {m:g} кг, {t:g} мин)" for i, f, m, t in x["lost"]) or "—"
        L += [f"**{x['scenario']}.** B: {x['b']} → {x['b_tot']}; C: {x['c']} → {x['c_tot']}. "
              f"Точки, которые C вывозит, а B — нет: {lost}.", ""]
    s3 = next((x for x in losses if x["scenario"] == "S3/base"), None)
    if s3:
        L += ["### Разбор S3 (исходный прогон)", "",
              "М2 (55 кг / 35 мин) в режиме B выбирает рейс только для себя: S1+S2+S3 — три срочные точки, 50 кг, 30 мин. "
              "Это лучший одиночный рейс М2, но он забирает обе лёгкие партии, которые могла бы увезти М1 (40 кг / 20 мин). "
              "Срочная точка **L** (45 кг) тяжелее лимита М1 и после выбора М2 остаётся без машины; М1 добирает только "
              "несрочную N1. Итог B: 3 срочные, 65 кг.",
              "",
              "Совместный план C отдаёт М1 пару S1+S2 (40 кг, 20 мин — ровно в лимит), а М2 — L+S3 (55 кг, 35 мин — ровно в лимит). "
              "Итог C: 4 срочные, 95 кг. Разница: +1 срочная точка (L) и +30 кг.", ""]
    L += ["## Контрольные сравнения со стр. 12–13", "", "| Проверка | Режим | Ожидалось | Факт | Совпало |", "|---|---|---|---|---|"]
    for c in controls:
        L.append(f"| {c['name']} | {c['mode']} | {c['expected']} | {c['actual']} | {'да' if c['pass'] else 'НЕТ'} |")
    L += ["", "Кортеж (срочных, кг, мин) считается по всей смене, включая выполненные заезды.", ""]
    with open(os.path.join(OUT, "report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))


if __name__ == "__main__":
    sys.exit(main())
