"""Имитатор простого ультразвукового датчика заполненности — для демонстрации без железа.

Одно показание (до мусора 15 см в баке глубиной 120 см -> 88 %):
    python tools/sensor_sim.py --point C --depth 120 --distance 15

Бак постепенно наполняется: каждые 5 секунд мусор ближе на 10 см, 6 показаний:
    python tools/sensor_sim.py --point B --depth 120 --distance 90 --step 10 --every 5 --count 6

Настоящий датчик (например, ESP32 + HC-SR04) шлёт тот же POST-запрос на /api/sensor.
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request


def send(url, payload, key=None):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url.rstrip("/") + "/api/sensor", data=data, method="POST",
                                 headers={"Content-Type": "application/json"})
    if key:
        req.add_header("X-Sensor-Key", key)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode("utf-8"))


def main():
    ap = argparse.ArgumentParser(description="Имитатор датчика заполненности контейнера")
    ap.add_argument("--url", default="http://127.0.0.1:8765", help="адрес диспетчерской")
    ap.add_argument("--point", required=True, help="код контейнера, например C")
    ap.add_argument("--sensor", default=None, help="номер датчика (по умолчанию S-<код>)")
    ap.add_argument("--depth", type=float, default=120, help="глубина бака, см")
    ap.add_argument("--distance", type=float, required=True, help="расстояние от датчика до мусора, см")
    ap.add_argument("--step", type=float, default=0, help="на сколько см мусор ближе с каждым показанием")
    ap.add_argument("--every", type=float, default=5, help="пауза между показаниями, с")
    ap.add_argument("--count", type=int, default=1, help="сколько показаний отправить")
    args = ap.parse_args()
    key = os.environ.get("GREENTECH_SENSOR_KEY")
    sensor = args.sensor or f"S-{args.point}"
    dist = args.distance
    for i in range(args.count):
        res = send(args.url, {"sensor_id": sensor, "point": args.point,
                              "distance_cm": max(0.0, dist), "depth_cm": args.depth}, key)
        if res.get("ok"):
            r = res["reading"]
            print(f"[{r['ts']}] {sensor} -> контейнер {r['point']}: до мусора {max(0.0, dist):g} см -> {r['fill']}%")
        else:
            print("Ошибка:", "; ".join(res.get("errors", [])), file=sys.stderr)
            return 1
        dist -= args.step
        if i < args.count - 1:
            time.sleep(args.every)
    return 0


if __name__ == "__main__":
    sys.exit(main())
