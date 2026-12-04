"""Диспетчерская «План вывоза вторсырья» — локальный сервер без зависимостей.

Запуск только на этом компьютере:
    python greentech/server.py                    -> http://127.0.0.1:8765
Чтобы телефоны по QR и датчики в той же сети Wi-Fi могли присылать показания:
    python greentech/server.py --host 0.0.0.0     -> http://<адрес компьютера>:8765

Датчики можно защитить ключом: задайте переменную окружения GREENTECH_SENSOR_KEY,
тогда датчик должен присылать заголовок X-Sensor-Key с тем же значением.
"""
import argparse
import json
import os
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "experiments"))
import planner  # noqa: E402
import qr  # noqa: E402
import readings  # noqa: E402

WEB = os.path.join(HERE, "web")
DATA = os.path.join(ROOT, "data")
SHIFTS = os.path.join(ROOT, "experiments", "shifts.json")
DEFAULT_STORE = os.path.join(ROOT, "runtime", "readings.jsonl")
MAP = os.path.join(DATA, "map", "campus_map.json")
PAGES = {"/": "index.html", "/report": "report.html", "/qr": "qr.html", "/map": "map.html"}


def presets():
    out = []
    for name in sorted(os.listdir(DATA)):
        if name.endswith(".json"):
            with open(os.path.join(DATA, name), encoding="utf-8") as f:
                d = json.load(f)
            st = {k: d[k] for k in ("points", "vehicles", "done")}
            if d.get("depot"):
                st["depot"] = d["depot"]
            if d.get("map"):
                st["map"] = d["map"]
            out.append({"key": name, "title": d.get("title", name), "map": d.get("map"), "state": st})
    if os.path.exists(SHIFTS):
        with open(SHIFTS, encoding="utf-8") as f:
            for s in json.load(f)["shifts"]:
                out.append({"key": s["id"], "title": f"Эксперимент {s['id']}: {s['title']}",
                            "state": {"points": s["points"], "vehicles": s["vehicles"], "done": []}})
    return out


def lan_ip():
    """Адрес компьютера в локальной сети (пакеты не отправляются)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


class Handler(BaseHTTPRequestHandler):
    store: readings.ReadingStore = None
    bound_host = "127.0.0.1"
    port = 8765

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1")

    def do_GET(self):
        url = urlsplit(self.path)
        q = parse_qs(url.query)
        if url.path == "/api/presets":
            return self._send(200, presets())
        if url.path == "/api/readings":
            try:
                after = int(q.get("after", ["0"])[0])
            except ValueError:
                after = 0
            return self._send(200, {"ok": True, "readings": self.store.list(after_id=after),
                                    "latest": self.store.latest(), "levels": readings.QR_LEVELS,
                                    "next_id": self.store.next_id()})
        if url.path == "/api/info":
            ip = lan_ip()
            open_to_lan = self.bound_host not in ("127.0.0.1", "localhost")
            return self._send(200, {"lan_ip": ip, "port": self.port, "open_to_lan": open_to_lan,
                                    "phone_base": f"http://{ip}:{self.port}",
                                    "sensor_key_required": bool(os.environ.get("GREENTECH_SENSOR_KEY"))})
        if url.path == "/api/map":
            if not os.path.isfile(MAP):
                return self._send(404, {"ok": False, "error": "Карта не собрана: python tools/build_campus_map.py"})
            with open(MAP, "rb") as f:
                return self._send(200, f.read())
        if url.path == "/api/qr":
            text = q.get("text", [""])[0]
            if not text or len(text.encode("utf-8")) > 200:
                return self._send(400, {"ok": False, "error": "Текст для QR пустой или длиннее 200 байт"})
            return self._send(200, qr.qr_svg(text).encode("utf-8"), "image/svg+xml; charset=utf-8")
        name = PAGES.get(url.path, url.path.lstrip("/"))
        fp = os.path.normpath(os.path.join(WEB, name))
        if not fp.startswith(WEB + os.sep) or not os.path.isfile(fp):
            return self._send(404, {"error": "not found"})
        ctype = {"html": "text/html", "js": "text/javascript", "css": "text/css"}.get(
            fp.rsplit(".", 1)[-1], "application/octet-stream") + "; charset=utf-8"
        with open(fp, "rb") as f:
            self._send(200, f.read(), ctype)

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > 2_000_000:
                return self._send(413, {"ok": False, "errors": [{"field": "file", "message": "Файл больше 2 МБ"}]})
            req = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(req, dict):
                raise ValueError
        except (ValueError, json.JSONDecodeError):
            return self._send(400, {"ok": False, "errors": [{"field": "body", "message": "Некорректный JSON"}]})
        path = urlsplit(self.path).path
        if path == "/api/plan":
            mode = req.get("mode", "C")
            if mode not in planner.MODES:
                return self._send(400, {"ok": False, "errors": [{"field": "mode", "message": "Неизвестный режим"}]})
            return self._send(200, planner.build_plan(req.get("state", {}), mode))
        if path == "/api/import":
            return self._send(200, planner.parse_shift_file(req.get("text", ""), req.get("filename", "")))
        if path == "/api/compare":
            res = planner.compare_modes(req.get("state", {}))
            if res.get("ok"):
                import reference_bruteforce as ref  # независимый полный перебор
                st = planner.normalize(req["state"])
                n_free = len(st["points"]) - len(st["done"])
                res["reference"] = ref.solve(st) if n_free <= 10 else None  # 3^10 = 59 049
            return self._send(200, res)
        if path == "/api/readings":  # отметка человека по QR
            rec, errors = readings.parse_qr(req)
            if errors:
                return self._send(400, {"ok": False, "errors": errors})
            return self._send(200, {"ok": True, "reading": self.store.add(rec)})
        if path == "/api/sensor":  # простой датчик
            key = os.environ.get("GREENTECH_SENSOR_KEY")
            if key and self.headers.get("X-Sensor-Key") != key:
                return self._send(403, {"ok": False, "errors": ["Неверный ключ датчика (X-Sensor-Key)"]})
            rec, errors = readings.parse_sensor(req)
            if errors:
                return self._send(400, {"ok": False, "errors": errors})
            return self._send(200, {"ok": True, "reading": self.store.add(rec)})
        if path == "/api/readings/clear":
            if not self._is_local():
                return self._send(403, {"ok": False, "errors": ["Очистка доступна только с компьютера диспетчера"]})
            self.store.clear()
            return self._send(200, {"ok": True})
        self._send(404, {"error": "not found"})

    def log_message(self, fmt, *args):
        sys.stderr.write("[server] " + fmt % args + "\n")


def make_server(host="127.0.0.1", port=8765, store_path=DEFAULT_STORE):
    Handler.store = readings.ReadingStore(store_path)
    Handler.bound_host = host
    srv = ThreadingHTTPServer((host, port), Handler)
    Handler.port = srv.server_address[1]
    return srv


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1",
                    help="0.0.0.0 — принимать показания с телефонов и датчиков в той же сети")
    ap.add_argument("--store", default=DEFAULT_STORE, help="файл истории показаний")
    args = ap.parse_args()
    srv = make_server(args.host, args.port, args.store)
    print(f"Диспетчерская запущена: http://127.0.0.1:{Handler.port}", flush=True)
    if args.host != "127.0.0.1":
        print(f"Для телефонов и датчиков: http://{lan_ip()}:{Handler.port}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
