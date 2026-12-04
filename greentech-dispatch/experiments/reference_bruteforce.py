"""Независимый эталон: полный перебор 3^n назначений (пропустить / М1 / М2).

Не импортирует planner.py — своя проверка лимитов и своё сравнение планов,
чтобы ошибка в планировщике не «подтверждала» сама себя.
"""
import itertools

URGENT = 85


def check_plan(state, assignment):
    """Нарушения плана: превышения лимитов, повторные назначения, точки вне смены."""
    issues = []
    pts = {p["id"]: p for p in state["points"]}
    done_ids = [d["point"] for d in state.get("done", [])]
    all_ids = done_ids + [i for ids in assignment.values() for i in ids]
    for i in set(all_ids):
        if all_ids.count(i) > 1:
            issues.append(f"повторное назначение {i}")
    for v in state["vehicles"]:
        m = sum(d["mass"] for d in state.get("done", []) if d["vehicle"] == v["id"])
        t = sum(d["time"] for d in state.get("done", []) if d["vehicle"] == v["id"])
        new = assignment.get(v["id"], [])
        for i in new:
            if i not in pts:
                issues.append(f"точка {i} отсутствует")
                continue
            m += pts[i]["mass"]
            t += pts[i]["time"]
        if new and (m > v["mass_limit"] + 1e-9 or t > v["time_limit"] + 1e-9):
            issues.append(f"{v['id']}: превышение лимита ({m} кг / {v['mass_limit']}, {t} мин / {v['time_limit']})")
    return issues


def totals(state, assignment):
    """(срочных, масса, время) по всей смене, включая выполненные заезды."""
    pts = {p["id"]: p for p in state["points"]}
    u = m = t = 0
    for d in state.get("done", []):
        u += d["fill"] >= URGENT
        m += d["mass"]
        t += d["time"]
    for ids in assignment.values():
        for i in ids:
            u += pts[i]["fill"] >= URGENT
            m += pts[i]["mass"]
            t += pts[i]["time"]
    n = lambda x: int(round(x)) if abs(x - round(x)) < 1e-9 else round(x, 6)
    return int(u), n(m), n(t)


def solve(state):
    vehicles = [v["id"] for v in state["vehicles"]]
    done_ids = {d["point"] for d in state.get("done", [])}
    free = sorted(p["id"] for p in state["points"] if p["id"] not in done_ids)
    best = None
    checked = 0
    for combo in itertools.product(range(len(vehicles) + 1), repeat=len(free)):
        assignment = {v: [] for v in vehicles}
        for pid, choice in zip(free, combo):
            if choice:
                assignment[vehicles[choice - 1]].append(pid)
        checked += 1
        if check_plan(state, assignment):
            continue
        u, m, t = totals(state, assignment)
        score = (u, m, -t)
        if best is None or score > best[0]:
            best = (score, assignment)
    (u, m, negt), assignment = best
    return {"urgent": u, "mass": m, "time": -negt, "assignment": assignment, "checked": checked}
