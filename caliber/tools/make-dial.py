"""Render bagian diam Caliber ke PNG di ukuran aslinya: pelat dial (tick, angka jam), dasar subdial, dan gelombang jantung.

    python caliber/tools/make-dial.py

Tiap gambar dirender 8x lalu diperkecil dalam cahaya linear (bukan nilai sRGB), jadi tepi garis tipis nggak bergerigi dan
nggak menggelap seperti garis yang digambar langsung oleh jam. Ukuran dan warnanya sama dengan v1.0.1.
Hasil: caliber/resources/drawables/{dial,sub,sub_none,sub_spent,ecg1,ecg2,ecg3}.png. Butuh Pillow + numpy.
"""
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

DRAW = Path(__file__).resolve().parents[1] / "resources" / "drawables"
S = 8


def hexc(c: int) -> tuple:
    return (c >> 16 & 255, c >> 8 & 255, c & 255)


class Plate:
    """Kanvas hitam w x h px; semua koordinat dalam px, relatif ke pusat (cx, cy) kanvas."""

    def __init__(self, w: int, h: int, cx: float, cy: float):
        self.im = Image.new("RGB", (w * S, h * S))
        self.d = ImageDraw.Draw(self.im)
        self.cx, self.cy = cx, cy

    def p(self, x: float, y: float) -> tuple:
        return ((self.cx + x) * S, (self.cy + y) * S)

    def disc(self, r: float, c: int, x: float = 0, y: float = 0) -> None:
        self.d.ellipse([*self.p(x - r, y - r), *self.p(x + r, y + r)], fill=hexc(c))

    def ring(self, r: float, w: float, c: int, a0: float = 0, a1: float = 360) -> None:
        """Busur dari a0 ke a1 (0 = jam 12, searah jarum jam), r = jari-jari garis tengahnya."""
        pts = [(math.sin(math.radians(a)), -math.cos(math.radians(a))) for a in np.linspace(a0, a1, int(abs(a1 - a0) * 4) + 2)]
        out = [self.p(x * (r + w / 2), y * (r + w / 2)) for x, y in pts]
        inn = [self.p(x * (r - w / 2), y * (r - w / 2)) for x, y in reversed(pts)]
        self.d.polygon(out + inn, fill=hexc(c))

    def bar(self, a: float, r0: float, r1: float, hw: float, c: int) -> None:
        dx, dy = math.sin(math.radians(a)), -math.cos(math.radians(a))
        self.d.polygon([self.p(dx * r - dy * s * hw, dy * r + dx * s * hw) for r, s in ((r0, 1), (r1, 1), (r1, -1), (r0, -1))], fill=hexc(c))

    def done(self) -> np.ndarray:
        """Kecilkan dalam cahaya linear -> sRGB float 0..1."""
        a = np.asarray(self.im, dtype=float) / 255
        lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
        h, w, _ = lin.shape
        lin = lin.reshape(h // S, S, w // S, S, 3).mean((1, 3))
        return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)


def save(a: np.ndarray, name: str) -> None:
    """Bulatkan ke RGB565 milik layar dengan abu-abu netral: pembulatan biasa membuat abu-abu gelap jadi kehijauan."""
    v = np.clip(a, 0, 1) * 255
    grey = (v.max(2) - v.min(2)) < 3
    five = np.round(v / 255 * 31)
    six = np.round(v[..., 1] / 255 * 63)
    g5 = np.round(v.mean(2) / 255 * 31)
    for i in range(3):
        five[..., i] = np.where(grey, g5, five[..., i])
    six = np.where(grey, g5 * 2 + (g5 > 15), six)
    out = np.stack([five[..., 0] * 255 / 31, six * 255 / 63, five[..., 2] * 255 / 31], 2)
    Image.fromarray(out.round().astype("uint8")).save(DRAW / name, optimize=True)
    print(f"{name}: {out.shape[1]}x{out.shape[0]}, {(DRAW / name).stat().st_size} B")


def facet(d: Plate, a: float, r0: float, r1: float, hw: float) -> None:
    """Indeks berpunggung: dua sisi miring yang menangkap cahaya dari kiri atas, sama dengan jarum baja di T3FaceView.mc."""
    dx, dy = math.sin(math.radians(a)), -math.cos(math.radians(a))
    for k in (-1, 1):
        g = k * (dy + dx) * 0.7071
        v = round(206 + (40 if g > 0 else 76) * g)
        d.d.polygon([d.p(dx * r - dy * w, dy * r + dx * w) for r, w in ((r0, 0), (r1, 0), (r1, k * hw), (r0, k * hw))], fill=(v, v, v - 4))


def dial(steel: bool = False) -> None:
    d = Plate(390, 390, 195, 195)
    d.ring(193, 1, 0x222222)
    for i in range(60):
        if i % 5:
            d.bar(i * 6, 184, 190, 0.55, 0x686868)
    for h in range(1, 12):
        if h not in (3, 9):
            r0 = 172 if h == 6 else 166
            facet(d, h * 30, r0, 183, 2.25) if steel else d.bar(h * 30, r0, 183, 1.75, 0xD8D8D4)
    for a in (-2.2, 2.2):
        facet(d, a, 160, 183, 2) if steel else d.bar(a, 160, 183, 1.5, 0xD8D8D4)
    d.disc(2.5, 0xD97757, 0, -188)
    save(d.done(), "dial_steel.png" if steel else "dial.png")


SUB = 127  # ganjil: drawCircle/drawArc berpusat di tengah piksel, jadi dasar subdial juga


def sub(name: str, track: int, low: int | None) -> None:
    d = Plate(SUB, SUB, SUB / 2, SUB / 2)
    r = 60
    d.disc(r + 1, 0x282B30)
    d.disc(r - 1, 0x0A0A0A)
    for k in range(4):
        d.ring(14 + k * 7, 1, 0x17181B)
    ang = lambda p: 225 + 2.7 * p  # noqa: E731
    d.ring(r - 5, 3, track, ang(0), ang(100))
    if low is not None:
        d.ring(r - 5, 3, low, ang(0), ang(10))
    for i in range(11):
        if i % 5 == 0:
            d.bar(ang(i * 10), r - 17, r - 9, 0.7, 0x808080)
        else:
            d.bar(ang(i * 10), r - 13, r - 9, 0.6, 0x6E2427 if i == 1 and low is not None else 0x4A4A4A)
    save(d.done(), name)


# Satu detak: gelombang P, kompleks QRS, gelombang T. Waktunya sama dengan gelombang v1.0.1, tapi P dan T jadi lengkung, bukan
# segitiga. (pusat, lebar, tinggi; + = ke atas) dalam satuan detak dan amplitudo R.
BUMPS = [(0.24, 0.035, 0.20), (0.82, 0.055, 0.25)]
QRS = [(0.40, 0.0), (0.44, -0.15), (0.50, 1.0), (0.56, -0.45), (0.60, 0.0)]
W, H, AMP = 76, 30, 10
TAIL, HEAD, DOT = (0x50, 0x2C, 0x22), (0xD9, 0x77, 0x57), (0xF2, 0xC4, 0xB4)


def beat(u: float, n: int) -> float:
    if QRS[0][0] <= u <= QRS[-1][0]:
        for (a, va), (b, vb) in zip(QRS, QRS[1:]):
            if u <= b:
                return va + (vb - va) * (u - a) / (b - a)
    # Dua detak atau lebih: P dibuang supaya detaknya tetap terbaca.
    return sum(h * math.exp(-(((u - c) / w) ** 2)) for c, w, h in BUMPS if not (n > 1 and c < 0.4))


def ecg(n: int, dim: float, name: str) -> None:
    """Gelombang n detak: garis menebal dan menyala makin ke kanan, ujungnya titik terang."""
    x0, x1, y = 2.0, W - 4.0, H / 2
    d = Plate(W, H, 0, 0)
    pts = []
    for i in range(1201):
        f = i / 1200
        u = f * n
        pts.append((x0 + f * (x1 - x0), y - AMP * beat(u - math.floor(u) if u < n else 1.0, n), f))
    for x, yy, f in pts:
        g = min(1.0, f / 0.8) ** 1.3
        c = tuple(round(a + (b - a) * g) for a, b in zip(TAIL, HEAD))
        r = (0.55 + (0.5, 0.4, 0.3)[n - 1] * g) * S
        d.d.ellipse([x * S - r, yy * S - r, x * S + r, yy * S + r], fill=c)
    r = 2.5 * S
    d.d.ellipse([x1 * S - r, y * S - r, x1 * S + r, y * S + r], fill=DOT)
    save(d.done() * dim, name)


def wait(n: int) -> None:
    """Gelombang berwarna rata yang redup: bagian yang belum dilewati titik terang (varian PULSE)."""
    x0, y = 2.0, H / 2
    d = Plate(W, H, 0, 0)
    for i in range(1201):
        f = i / 1200
        u = f * n
        x, yy, rr = x0 + f * 72, y - AMP * beat(u - math.floor(u) if u < n else 1.0, n), 0.9 * S
        d.d.ellipse([x * S - rr, yy * S - rr, x * S + rr, yy * S + rr], fill=HEAD)
    save(d.done() * 0.26, f"ecg{n}_wait.png")


if __name__ == "__main__":
    for n in (1, 2, 3):
        wait(n)
    dial()
    dial(True)
    sub("sub.png", 0x202226, 0x4A1719)
    sub("sub_none.png", 0x202226, None)
    sub("sub_spent.png", 0x3A1214, 0x3A1214)
    for n in (1, 2, 3):
        ecg(n, 1.0, f"ecg{n}.png")
        ecg(n, 0.6, f"ecg{n}_dim.png")  # saat jarum menit melintas
