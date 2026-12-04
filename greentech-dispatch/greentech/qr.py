"""Генератор QR-кодов без внешних библиотек (ISO/IEC 18004).

Режим «байты» (UTF-8), уровень коррекции M (~15 %), версии 1–10 (до 213 байт).
Достаточно для ссылки вида http://10.0.0.5:8765/report?id=A&name=Корпус%201.

    svg = qr_svg("http://...")      # готовая картинка для печати
    matrix = encode("http://...")   # list[list[bool]], True — тёмный модуль
"""
from __future__ import annotations

# (всего кодовых слов, EC-слов в блоке, [(число блоков, данных в блоке), ...]) для уровня M
_TABLE_M = {
    1: (26, 10, [(1, 16)]),
    2: (44, 16, [(1, 28)]),
    3: (70, 26, [(1, 44)]),
    4: (100, 18, [(2, 32)]),
    5: (134, 24, [(2, 43)]),
    6: (172, 16, [(4, 27)]),
    7: (196, 18, [(4, 31)]),
    8: (242, 22, [(2, 38), (2, 39)]),
    9: (292, 22, [(3, 36), (2, 37)]),
    10: (346, 26, [(4, 43), (1, 44)]),
}
_ALIGN = {1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
          7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]}
_ECL_BITS_M = 0b00

# ----------------------------------------------------------------------------- Рид — Соломон, GF(256)
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gf_mul(a, b):
    if a == 0 or b == 0:
        return 0
    return _EXP[_LOG[a] + _LOG[b]]


def rs_generator(degree):
    g = [1]
    for i in range(degree):
        # g *= (x - α^i)
        ng = [0] * (len(g) + 1)
        for j, c in enumerate(g):
            ng[j] ^= c
            ng[j + 1] ^= _gf_mul(c, _EXP[i])
        g = ng
    return g


def rs_remainder(data, degree):
    gen = rs_generator(degree)
    res = list(data) + [0] * degree
    for i in range(len(data)):
        coef = res[i]
        if coef:
            for j in range(1, len(gen)):
                res[i + j] ^= _gf_mul(gen[j], coef)
    return res[len(data):]


# ----------------------------------------------------------------------------- данные
def _choose_version(nbytes):
    for v in range(1, 11):
        data_cw = sum(n * k for n, k in _TABLE_M[v][2])
        cc_bits = 8 if v <= 9 else 16
        if 4 + cc_bits + 8 * nbytes <= data_cw * 8:
            return v
    raise ValueError(f"Слишком длинный текст для QR ({nbytes} байт, максимум 213)")


def data_codewords(text: str, version: int | None = None):
    raw = text.encode("utf-8")
    v = version or _choose_version(len(raw))
    total, ec, groups = _TABLE_M[v]
    data_cw = sum(n * k for n, k in groups)
    bits = []

    def put(val, n):
        bits.extend((val >> (n - 1 - i)) & 1 for i in range(n))

    put(0b0100, 4)
    put(len(raw), 8 if v <= 9 else 16)
    for b in raw:
        put(b, 8)
    cap = data_cw * 8
    put(0, min(4, cap - len(bits)))
    while len(bits) % 8:
        bits.append(0)
    cws = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = [0xEC, 0x11]
    k = 0
    while len(cws) < data_cw:
        cws.append(pad[k % 2])
        k += 1
    return v, cws


def final_codewords(v, cws):
    total, ec, groups = _TABLE_M[v]
    blocks, pos = [], 0
    for n, k in groups:
        for _ in range(n):
            blocks.append(cws[pos:pos + k])
            pos += k
    ecs = [rs_remainder(b, ec) for b in blocks]
    out = []
    for i in range(max(len(b) for b in blocks)):
        for b in blocks:
            if i < len(b):
                out.append(b[i])
    for i in range(ec):
        for e in ecs:
            out.append(e[i])
    assert len(out) == total
    return out


# ----------------------------------------------------------------------------- матрица
def format_bits(mask):
    data = (_ECL_BITS_M << 3) | mask
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    return ((data << 10) | (rem & 0x3FF)) ^ 0x5412


def version_bits(v):
    rem = v
    for _ in range(12):
        rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
    return (v << 12) | (rem & 0xFFF)


_MASKS = [
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: x * y % 2 + x * y % 3 == 0,
    lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
]


class _Matrix:
    def __init__(self, v):
        self.v = v
        self.size = 17 + 4 * v
        self.m = [[False] * self.size for _ in range(self.size)]
        self.fn = [[False] * self.size for _ in range(self.size)]
        self._function_patterns()

    def set_fn(self, x, y, dark):
        self.m[y][x] = dark
        self.fn[y][x] = True

    def _finder(self, cx, cy):
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                x, y = cx + dx, cy + dy
                if 0 <= x < self.size and 0 <= y < self.size:
                    d = max(abs(dx), abs(dy))
                    self.set_fn(x, y, d not in (2, 4))

    def _function_patterns(self):
        s = self.size
        for i in range(s):
            self.set_fn(6, i, i % 2 == 0)
            self.set_fn(i, 6, i % 2 == 0)
        self._finder(3, 3)
        self._finder(s - 4, 3)
        self._finder(3, s - 4)
        pos = _ALIGN[self.v]
        for i, a in enumerate(pos):
            for j, b in enumerate(pos):
                if (i == 0 and j == 0) or (i == 0 and j == len(pos) - 1) or (i == len(pos) - 1 and j == 0):
                    continue
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self.set_fn(a + dx, b + dy, max(abs(dx), abs(dy)) != 1)
        self.draw_format(0)  # резервирует место; реальные биты — после выбора маски
        if self.v >= 7:
            bits = version_bits(self.v)
            for i in range(18):
                bit = (bits >> i) & 1 == 1
                a, b = s - 11 + i % 3, i // 3
                self.set_fn(a, b, bit)
                self.set_fn(b, a, bit)

    def draw_format(self, mask):
        s = self.size
        bits = format_bits(mask)
        g = lambda i: (bits >> i) & 1 == 1
        for i in range(6):
            self.set_fn(8, i, g(i))
        self.set_fn(8, 7, g(6))
        self.set_fn(8, 8, g(7))
        self.set_fn(7, 8, g(8))
        for i in range(9, 15):
            self.set_fn(14 - i, 8, g(i))
        for i in range(8):
            self.set_fn(s - 1 - i, 8, g(i))
        for i in range(8, 15):
            self.set_fn(8, s - 15 + i, g(i))
        self.set_fn(8, s - 8, True)  # тёмный модуль

    def draw_codewords(self, data):
        s = self.size
        i = 0
        right = s - 1
        while right >= 1:
            if right == 6:
                right = 5
            for vert in range(s):
                for j in range(2):
                    x = right - j
                    upward = ((right + 1) & 2) == 0
                    y = s - 1 - vert if upward else vert
                    if not self.fn[y][x] and i < len(data) * 8:
                        self.m[y][x] = (data[i >> 3] >> (7 - (i & 7))) & 1 == 1
                        i += 1
            right -= 2

    def apply_mask(self, mask):
        f = _MASKS[mask]
        for y in range(self.size):
            for x in range(self.size):
                if not self.fn[y][x] and f(x, y):
                    self.m[y][x] = not self.m[y][x]

    def penalty(self):
        s, m = self.size, self.m
        score = 0
        for lines in (m, [list(c) for c in zip(*m)]):
            for row in lines:
                run, prev = 0, None
                for c in row:
                    if c == prev:
                        run += 1
                    else:
                        if run >= 5:
                            score += 3 + run - 5
                        run, prev = 1, c
                if run >= 5:
                    score += 3 + run - 5
                bits = "".join("1" if c else "0" for c in row)
                score += 40 * (bits.count("10111010000") + bits.count("00001011101"))
        for y in range(s - 1):
            for x in range(s - 1):
                if m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                    score += 3
        dark = sum(sum(r) for r in m)
        score += 10 * (abs(dark * 20 - s * s * 10) // (s * s))
        return score


def encode(text: str, mask: int | None = None):
    v, cws = data_codewords(text)
    data = final_codewords(v, cws)
    best = None
    for msk in ([mask] if mask is not None else range(8)):
        mat = _Matrix(v)
        mat.draw_codewords(data)
        mat.apply_mask(msk)
        mat.draw_format(msk)
        p = mat.penalty()
        if best is None or p < best[0]:
            best = (p, mat)
    return best[1].m


def qr_svg(text: str, scale: int = 8, border: int = 4) -> str:
    m = encode(text)
    n = len(m) + 2 * border
    path = "".join(f"M{x + border},{y + border}h1v1h-1z" for y, row in enumerate(m) for x, c in enumerate(row) if c)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" width="{n * scale}" height="{n * scale}" '
            f'shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>'
            f'<path d="{path}" fill="#000"/></svg>')
