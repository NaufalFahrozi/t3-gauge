#!/usr/bin/env python3
"""Buat ikon notifikasi 56x56 RGBA (ukuran native 1:1 slot `notification.icon` fr165).

Di hardware asli Forerunner 165, ikon notifikasi berukuran lebih besar (mis. 85x85) bisa
terpotong/ter-crop, bukan diskalakan OS. Jadi ikon dibuat tepat 56x56 dengan latar transparan
(RGBA, dikompilasi `automaticPalette="false" dithering="none" compress="true"` -> 16-bpp + alpha)
supaya menyatu mulus di atas gradien latar notifikasi Garmin OS.

Notifikasi dikirim dari background (memori 64 KB), jadi ikonnya bitmap jadi, bukan digambar saat jalan.
Komposisi mengikuti tampilan app: logo provider resmi di tengah cincin. Sejak v0.4.0 cincin = SISA kuota
(mengosong seperti baterai, sama dengan app):
  - warn: busur amber 18% (sisa) di atas track abu (80-89% terpakai, saat threshold alert diset 80%).
  - crit: busur merah 10% (sisa) di atas track abu (90-99% terpakai).
  - full: track kosong merah redup tanpa busur (100% terpakai, habis total; sama dengan track app).
  - reset: cincin hijau dengan kepala panah (simbol "terisi lagi").
  - resetw: sama tapi kuning, untuk reset saat limit mingguan masih >= 90% terpakai (sisa <= 10%).

  python watch/tools/make-notif-icons.py [logo_claude.png logo_gemini.png [out_dir]]

Logo hi-res: sumber resmi di watch/resources/drawables/LOGOS.md (claude.com/icon.png, ikon Gemini gstatic).
Tanpa argumen, fallback memakai watch/resources/drawables/logo_{claude,gemini}_48.png.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 56           # native 1:1 slot notifikasi fr165 (anti-crop di hardware asli)
SS = 8              # supersampling untuk cincin & kepala panah
TRACK = (0x4A, 0x4A, 0x4A, 255)
CRIT = (0xFF, 0x40, 0x40, 255)
OK = (0x33, 0xDD, 0x77, 255)
WARN = (0xFF, 0xAA, 0x00, 255)
EMPTY = (0xA0, 0x22, 0x22, 255)  # Store.COLOR_CRIT_DIM: track kuota habis di app
RING_W = 6          # tebal cincin (px di 56x56); diameter luar 54 px, lubang dalam 42 px
LOGO = 28           # sisi logo (px) untuk warn/crit/full (tajam seperti glance, moat 7 px/sisi)
LOGO_RESET = 24     # jarak aman dari sayap dalam kepala panah (moat 9 px/sisi)


def ring(draw, box, width, color, start_deg, sweep_deg):
    """Arc searah jarum jam mulai jam 12, ujung membulat."""
    if sweep_deg <= 0:
        return
    if sweep_deg >= 360:
        draw.ellipse(box, outline=color, width=width)
        return
    a0 = -90 + start_deg
    a1 = a0 + sweep_deg
    draw.arc(box, a0, a1, fill=color, width=width)
    # Ujung bulat.
    cx = (box[0] + box[2]) / 2
    cy = (box[1] + box[3]) / 2
    r = (box[2] - box[0]) / 2 - width / 2
    for a in (a0, a1):
        x = cx + r * math.cos(math.radians(a))
        y = cy + r * math.sin(math.radians(a))
        draw.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill=color)


def arrow_head(draw, cx, cy, r, ang_deg, width, color):
    """Kepala panah segitiga di ujung arc (arah searah jarum jam)."""
    a = math.radians(ang_deg)
    px, py = cx + r * math.cos(a), cy + r * math.sin(a)
    # arah tangen searah jarum jam (koordinat layar: y ke bawah)
    tx, ty = -math.sin(a), math.cos(a)
    nx, ny = math.cos(a), math.sin(a)
    L = width * 1.75
    Wd = width * 1.1
    tip = (px + tx * L * 0.9, py + ty * L * 0.9)
    b1 = (px + nx * Wd - tx * L * 0.25, py + ny * Wd - ty * L * 0.25)
    b2 = (px - nx * Wd - tx * L * 0.25, py - ny * Wd - ty * L * 0.25)
    draw.polygon([tip, b1, b2], fill=color)


def logo_layer(path):
    im = Image.open(path).convert('RGBA')
    im = im.crop(im.getbbox())
    side = max(im.size)
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return sq


def make(logo, kind):
    S = SIZE * SS
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    w = RING_W * SS
    pad = 1 * SS  # margin 1 px -> diameter luar 54 px
    box = (pad, pad, S - pad - 1, S - pad - 1)
    cx = cy = (S - 1) / 2
    r = (box[2] - box[0]) / 2 - w / 2
    if kind in ('warn', 'crit', 'full'):
        d.ellipse(box, outline=EMPTY if kind == 'full' else TRACK, width=w)
        if kind == 'warn':
            ring(d, box, w, WARN, 0, 360 * 0.18)
        elif kind == 'crit':
            ring(d, box, w, CRIT, 0, 360 * 0.10)
        logo_sz = LOGO
    else:
        color = OK if kind == 'reset' else WARN
        # Cincin hampir penuh dengan celah + kepala panah: simbol refresh yang tetap terbaca kecil.
        gap = 54
        ring(d, box, w, color, gap / 2, 360 - gap - 14)
        arrow_head(d, cx, cy, r, -90 + 360 - gap / 2 - 14, w, color)
        logo_sz = LOGO_RESET
    # Downscale cincin terlebih dulu ke ukuran target, lalu composite logo langsung pada skala target
    # 28/24 px supaya logo tetap tajam (tidak pernah di-upscale 8x lalu di-downscale) dan presisi.
    small = img.resize((SIZE, SIZE), Image.LANCZOS)
    lg = logo.resize((logo_sz, logo_sz), Image.LANCZOS)
    off = (SIZE - logo_sz) // 2
    small.alpha_composite(lg, (off, off))
    return small


def main():
    drawables = Path(__file__).resolve().parent.parent / 'resources' / 'drawables'
    if len(sys.argv) == 1:
        c_src = drawables / 'logo_claude_48.png'
        g_src = drawables / 'logo_gemini_48.png'
        out = drawables
    elif len(sys.argv) >= 3:
        c_src = Path(sys.argv[1])
        g_src = Path(sys.argv[2])
        out = Path(sys.argv[3]) if len(sys.argv) > 3 else drawables
    else:
        print(__doc__)
        sys.exit(1)
    out.mkdir(parents=True, exist_ok=True)
    sources = [('claude', c_src), ('gemini', g_src)]
    for extra in ('codex', 'other'):
        p = drawables / f'logo_{extra}_48.png'
        if p.exists():
            sources.append((extra, p))
    for name, src in sources:
        logo = logo_layer(src)
        for kind in ('warn', 'crit', 'full', 'reset', 'resetw'):
            make(logo, kind).save(out / f'notif_{name}_{kind}.png')
    print('ok ->', out)


if __name__ == '__main__':
    main()
