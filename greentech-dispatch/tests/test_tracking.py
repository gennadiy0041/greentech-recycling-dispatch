"""Отслеживание заполненности: генератор QR, показания QR и датчиков, API сервера.
Запуск: python -m unittest discover -s tests -v"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "greentech"))
import qr  # noqa: E402
import readings  # noqa: E402
import server  # noqa: E402


# ------------------------------------------------------------------------------------------- QR
def decode(matrix):
    """Проверочный декодер: формат -> маска -> кодовые слова -> Рид — Соломон -> текст."""
    size = len(matrix)
    v = (size - 17) // 4
    # формат (вторая копия у правого верхнего и левого нижнего угла)
    bits = 0
    for i in range(8):
        bits |= int(matrix[8][size - 1 - i]) << i
    for i in range(8, 15):
        bits |= int(matrix[size - 15 + i][8]) << i
    mask = next(m for m in range(8) if qr.format_bits(m) == bits)
    fn = qr._Matrix(v).fn
    f = qr._MASKS[mask]
    raw = []
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                y = size - 1 - vert if ((right + 1) & 2) == 0 else vert
                if not fn[y][x]:
                    raw.append(matrix[y][x] ^ f(x, y))
        right -= 2
    total, ec, groups = qr._TABLE_M[v]
    cws = [int("".join("1" if b else "0" for b in raw[i * 8:i * 8 + 8]), 2) for i in range(total)]
    lens = [k for n, k in groups for _ in range(n)]
    blocks = [[] for _ in lens]
    pos = 0
    for i in range(max(lens)):
        for b, k in enumerate(lens):
            if i < k:
                blocks[b].append(cws[pos])
                pos += 1
    for i in range(ec):
        for b in range(len(lens)):
            blocks[b].append(cws[pos])
            pos += 1
    data = []
    for b, k in zip(blocks, lens):
        assert qr.rs_remainder(b[:k], ec) == b[k:], "ошибка Рида — Соломона"
        data += b[:k]
    bitstr = "".join(f"{c:08b}" for c in data)
    assert bitstr[:4] == "0100"
    cc = 8 if v <= 9 else 16
    n = int(bitstr[4:4 + cc], 2)
    payload = bytes(int(bitstr[4 + cc + 8 * i:12 + cc + 8 * i], 2) for i in range(n))
    return payload.decode("utf-8")


class QRCode(unittest.TestCase):
    def test_reed_solomon_reference_vector(self):
        # эталон из учебника по QR (thonky.com): «HELLO WORLD», версия 1-M
        data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
        self.assertEqual(qr.rs_remainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23])

    def test_format_and_version_bits_reference(self):
        table_m = ["101010000010010", "101000100100101", "101111001111100", "101101101001011",
                   "100010111111001", "100000011001110", "100111110010111", "100101010100000"]
        for mask, expected in enumerate(table_m):
            self.assertEqual(f"{qr.format_bits(mask):015b}", expected)
        self.assertEqual(f"{qr.version_bits(7):018b}", "000111110010010100")

    def test_finder_and_timing_patterns(self):
        m = qr.encode("http://10.20.0.216:8765/report?id=A")
        s = len(m)
        for ox, oy in ((0, 0), (s - 7, 0), (0, s - 7)):
            self.assertTrue(all(m[oy][ox + i] and m[oy + 6][ox + i] for i in range(7)))
            self.assertTrue(all(m[oy + 2 + i][ox + 2 + j] for i in range(3) for j in range(3)))
            self.assertFalse(m[oy + 1][ox + 1])
        self.assertEqual([m[6][i] for i in range(8, s - 8)], [i % 2 == 0 for i in range(8, s - 8)])

    def test_round_trip_many_lengths_and_versions(self):
        base = "http://10.20.0.216:8765/report?id="
        texts = ["A", base + "A", base + "C&name=" + "%D0%9E%D0%B1%D1%89%D0%B5%D0%B6%D0%B8%D1%82%D0%B8%D0%B5",
                 base + "Q1&name=Корпус 1", "x" * 150, "Ж" * 100]
        seen = set()
        for t in texts:
            m = qr.encode(t)
            seen.add(len(m))
            self.assertEqual(decode(m), t)
        for mask in range(8):  # все маски дают читаемый код
            self.assertEqual(decode(qr.encode(base + "B", mask=mask)), base + "B")
        self.assertGreaterEqual(len(seen), 4)

    def test_too_long(self):
        with self.assertRaises(ValueError):
            qr.encode("x" * 300)

    def test_svg(self):
        svg = qr.qr_svg("hello")
        self.assertTrue(svg.startswith("<svg") and "<path" in svg)


# ------------------------------------------------------------------------------------ показания
class Readings(unittest.TestCase):
    def test_sensor_fill(self):
        self.assertEqual(readings.sensor_fill(15, 120), 88)     # 87.5 -> 88
        self.assertEqual(readings.sensor_fill(0, 120), 100)
        self.assertEqual(readings.sensor_fill(120, 120), 0)
        self.assertEqual(readings.sensor_fill(150, 120), 0)     # шум датчика — не меньше 0
        for bad in ((-1, 120), (10, 0), ("10", 120)):
            with self.assertRaises(ValueError):
                readings.sensor_fill(*bad)

    def test_parse_qr(self):
        rec, err = readings.parse_qr({"point": " C ", "level": "almost", "by": "Айгуль"})
        self.assertEqual((err, rec["point"], rec["fill"], rec["source"]), ([], "C", 80, "qr"))
        self.assertTrue(readings.parse_qr({"point": "C", "level": "nope"})[1])
        self.assertTrue(readings.parse_qr({"level": "full"})[1])
        self.assertTrue(readings.parse_qr({"point": "C", "fill": 120})[1])
        self.assertEqual(len(readings.parse_qr({"point": "C", "level": "full", "by": "x" * 99})[0]["by"]), 40)

    def test_parse_sensor(self):
        rec, err = readings.parse_sensor({"sensor_id": "S-1", "point": "C", "distance_cm": 15, "depth_cm": 120})
        self.assertEqual((err, rec["fill"]), ([], 88))
        rec, err = readings.parse_sensor({"sensor_id": "S-1", "point": "C", "fill": 42})
        self.assertEqual((err, rec["fill"]), ([], 42))
        self.assertTrue(readings.parse_sensor({"point": "C", "fill": 42})[1])          # нет номера датчика
        self.assertTrue(readings.parse_sensor({"sensor_id": "S", "point": "C", "distance_cm": 5})[1])

    def test_store_persist_latest_clear(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "r.jsonl")
            s = readings.ReadingStore(path)
            a = s.add({"point": "C", "fill": 50, "source": "qr"})
            b = s.add({"point": "C", "fill": 95, "source": "sensor", "sensor_id": "S-1"})
            s.add({"point": "A", "fill": 0, "source": "qr"})
            with open(path, "a", encoding="utf-8") as f:
                f.write("{испорчено\n")
            s2 = readings.ReadingStore(path)  # после перезапуска история на месте
            self.assertEqual([r["id"] for r in s2.list()], [1, 2, 3])
            self.assertEqual(s2.latest()["C"]["fill"], 95)
            self.assertEqual(s2.latest()["A"]["fill"], 0)
            self.assertEqual([r["id"] for r in s2.list(after_id=b["id"])], [3])
            self.assertEqual(s2.add({"point": "B", "fill": 10, "source": "qr"})["id"], 4)
            self.assertLess(a["id"], b["id"])
            s2.clear()
            s3 = readings.ReadingStore(path)
            self.assertEqual(s3.list(), [])
            # после очистки номера продолжаются, а не начинаются с 1: диспетчерская помнит разобранные номера
            self.assertEqual(s3.add({"point": "C", "fill": 90, "source": "qr"})["id"], 5)
            self.assertEqual(readings.ReadingStore(path).next_id(), 6)


# ----------------------------------------------------------------------------------------- API
class ServerAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.srv = server.make_server("127.0.0.1", 0, os.path.join(cls.tmp.name, "r.jsonl"))
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.tmp.cleanup()

    def req(self, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        r = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(r, timeout=5) as resp:
                return resp.status, resp.headers.get("Content-Type"), resp.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Content-Type"), e.read()

    def test_flow_qr_sensor_list(self):
        self.req("/api/readings/clear", {})
        code, _, body = self.req("/api/readings", {"point": "C", "level": "over", "by": "Тест"})
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["reading"]["fill"], 100)
        code, _, body = self.req("/api/sensor", {"sensor_id": "S-C", "point": "C", "distance_cm": 60, "depth_cm": 120})
        self.assertEqual(json.loads(body)["reading"]["fill"], 50)
        code, _, body = self.req("/api/readings?after=0")
        d = json.loads(body)
        self.assertEqual([r["source"] for r in d["readings"]], ["qr", "sensor"])
        self.assertEqual(d["latest"]["C"]["fill"], 50)
        code, _, body = self.req("/api/readings", {"point": "C", "level": "???"})
        self.assertEqual(code, 400)

    def test_sensor_key(self):
        os.environ["GREENTECH_SENSOR_KEY"] = "secret"
        try:
            code, _, _ = self.req("/api/sensor", {"sensor_id": "S", "point": "A", "fill": 10})
            self.assertEqual(code, 403)
            code, _, _ = self.req("/api/sensor", {"sensor_id": "S", "point": "A", "fill": 10}, {"X-Sensor-Key": "secret"})
            self.assertEqual(code, 200)
        finally:
            del os.environ["GREENTECH_SENSOR_KEY"]

    def test_pages_qr_info(self):
        code, _, body = self.req("/api/map")
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(body)["sites"]), 3)
        for p in ("/", "/report?id=A&name=x", "/qr", "/map?site=uib"):
            code, ctype, _ = self.req(p)
            self.assertEqual((code, ctype.split(";")[0]), (200, "text/html"), p)
        code, ctype, body = self.req("/api/qr?text=" + urllib.request.quote("http://x/report?id=A"))
        self.assertEqual((code, ctype.split(";")[0]), (200, "image/svg+xml"))
        self.assertIn(b"<svg", body)
        self.assertEqual(self.req("/api/qr?text=" + "x" * 300)[0], 400)
        info = json.loads(self.req("/api/info")[2])
        self.assertFalse(info["open_to_lan"])
        self.assertEqual(self.req("/../server.py")[0], 404)


if __name__ == "__main__":
    unittest.main()
