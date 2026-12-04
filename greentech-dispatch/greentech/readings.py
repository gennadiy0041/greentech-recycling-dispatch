"""Показания заполненности контейнеров: QR-отметки людей и простые датчики.

Каждое показание — строка JSON в runtime/readings.jsonl (файл только дописывается, история не теряется):
  {id, ts, point, fill, source: "qr"|"sensor", by, sensor_id, distance_cm, depth_cm}

Простой датчик — ультразвуковой дальномер под крышкой. Он меряет расстояние до мусора;
процент заполнения = (глубина бака − расстояние) / глубина × 100.
"""
from __future__ import annotations

import json
import math
import os
import threading
from datetime import datetime

# Кнопки на странице отметки по QR: крупные, понятные, без ввода чисел
QR_LEVELS = {
    "empty": (5, "Пустой"),
    "half": (50, "Наполовину"),
    "almost": (80, "Почти полный"),
    "full": (90, "Полный"),
    "over": (100, "Переполнен"),
}
MAX_ID_LEN = 20
MAX_BY_LEN = 40


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def sensor_fill(distance_cm, depth_cm):
    """Процент заполнения по расстоянию от датчика до мусора. Округление до целого."""
    if not _num(distance_cm) or not _num(depth_cm) or depth_cm <= 0 or distance_cm < 0:
        raise ValueError("distance_cm ≥ 0 и depth_cm > 0")
    pct = (depth_cm - distance_cm) / depth_cm * 100
    return int(round(min(100.0, max(0.0, pct))))


def parse_qr(payload: dict):
    """Отметка человека по QR. Возвращает (запись, ошибки)."""
    errors = []
    point = str(payload.get("point", "")).strip()
    if not point or len(point) > MAX_ID_LEN:
        errors.append("Не указан код контейнера")
    level = payload.get("level")
    fill = payload.get("fill")
    if level is not None:
        if level not in QR_LEVELS:
            errors.append("Неизвестная отметка заполнения")
        else:
            fill = QR_LEVELS[level][0]
    if not _num(fill) or not (0 <= fill <= 100):
        errors.append("Заполнение должно быть от 0 до 100 %")
    by = str(payload.get("by", "") or "").strip()[:MAX_BY_LEN]
    rec = {"point": point, "fill": fill, "source": "qr", "by": by, "level": level}
    return rec, errors


def parse_sensor(payload: dict):
    """Показание датчика: либо готовый fill, либо distance_cm + depth_cm."""
    errors = []
    point = str(payload.get("point", "")).strip()
    sensor_id = str(payload.get("sensor_id", "")).strip()[:MAX_BY_LEN]
    if not point or len(point) > MAX_ID_LEN:
        errors.append("Не указан код контейнера (point)")
    if not sensor_id:
        errors.append("Не указан номер датчика (sensor_id)")
    rec = {"point": point, "source": "sensor", "sensor_id": sensor_id, "by": sensor_id}
    if "distance_cm" in payload or "depth_cm" in payload:
        try:
            rec["fill"] = sensor_fill(payload.get("distance_cm"), payload.get("depth_cm"))
            rec["distance_cm"] = payload["distance_cm"]
            rec["depth_cm"] = payload["depth_cm"]
        except ValueError:
            errors.append("Для датчика нужны distance_cm ≥ 0 и depth_cm > 0")
    else:
        fill = payload.get("fill")
        if not _num(fill) or not (0 <= fill <= 100):
            errors.append("Заполнение должно быть от 0 до 100 %")
        rec["fill"] = fill
    return rec, errors


class ReadingStore:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self._items = []
        floor = 1  # номера не повторяются даже после очистки: клиенты помнят, какие показания уже разобраны
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line:
                        try:
                            rec = json.loads(line)
                        except json.JSONDecodeError:
                            continue  # повреждённую строку пропускаем, остальное читаем
                        if "_next_id" in rec:
                            floor = max(floor, int(rec["_next_id"]))
                        elif isinstance(rec.get("id"), int):
                            self._items.append(rec)
        self._next = max(floor, max((r["id"] for r in self._items), default=0) + 1)

    def add(self, rec: dict, now: datetime | None = None) -> dict:
        with self.lock:
            rec = {k: v for k, v in rec.items() if v not in (None, "")}
            rec["id"] = self._next
            rec["ts"] = (now or datetime.now()).isoformat(timespec="seconds")
            self._next += 1
            self._items.append(rec)
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            return rec

    def list(self, after_id: int = 0, limit: int = 200):
        with self.lock:
            items = [r for r in self._items if r["id"] > after_id]
        return items[-limit:]

    def next_id(self) -> int:
        with self.lock:
            return self._next

    def latest(self):
        out = {}
        with self.lock:
            for r in self._items:
                out[r["point"]] = r
        return out

    def clear(self):
        with self.lock:
            self._items = []
            with open(self.path, "w", encoding="utf-8") as f:
                f.write(json.dumps({"_next_id": self._next}) + "\n")
