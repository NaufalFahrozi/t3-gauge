"""Buat bitmap font BMFont (format teks .fnt + atlas .png) dari file TTF, cuma subset glyph tertentu.

Resource compiler Connect IQ membaca font BMFont (SDK docs Core Topics > Resources > Fonts).
Dipakai untuk angka di app: subset digit + "%" + huruf satuan waktu, supaya kecil di memori.

    python watch/tools/make-font.py <font.ttf> <ukuran_px> <out_prefix> [glyph] [--plain-zero] [--wght <n>]

--plain-zero: buang kontur terkecil glyph "zero" (titik di tengah nol JetBrains Mono) lewat fontTools
sebelum rasterisasi, supaya nol polos (keputusan desain watch face, docs/desain-watchface.md).
--wght <n>: untuk font variabel (misalnya Roboto Condensed[wght]), set sumbu bobot ke n (500 = Medium)
lewat Pillow FreeTypeFont.set_variation_by_axes.

--snap: geser dan regangkan tiap glyph sedikit (di bawah 1 px) supaya batang hurufnya jatuh tepat di piksel, dan bulatkan
tinggi huruf besar ke piksel utuh. Dipakai font kecil watch face: tanpa ini I, L, N, 4 jadi dua kolom abu-abu yang buram.

Contoh (font ini diuji di ronde 3 lalu nggak dipakai, lihat docs/desain.md):
    python watch/tools/make-font.py BarlowCondensed-Medium.ttf 26 watch/resources/fonts/num
Butuh Pillow (dan fontTools untuk --plain-zero).
"""
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def plain_zero(ttf: str) -> str:
    """Salinan TTF sementara dengan nol polos: kontur glyph "zero" yang paling kecil (titik) dibuang."""
    from fontTools.pens.boundsPen import BoundsPen
    from fontTools.pens.recordingPen import RecordingPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib import TTFont

    f = TTFont(ttf)
    gs = f.getGlyphSet()
    rec = RecordingPen()
    gs["zero"].draw(rec)
    contours, cur = [], []
    for op, args in rec.value:
        cur.append((op, args))
        if op in ("closePath", "endPath"):
            contours.append(cur)
            cur = []

    def area(c):
        bp = BoundsPen(gs)
        for op, args in c:
            getattr(bp, op)(*args)
        x0, y0, x1, y1 = bp.bounds
        return (x1 - x0) * (y1 - y0)

    if len(contours) == 3:  # luar, dalam, titik
        pen = TTGlyphPen(gs)
        for c in sorted(contours, key=area)[1:]:
            for op, args in c:
                getattr(pen, op)(*args)
        f["glyf"]["zero"] = pen.glyph()
    tmp = Path(tempfile.mkdtemp(prefix="plain0-")) / Path(ttf).name
    f.save(tmp)
    return str(tmp)


def snapped(ttf: str, size: int, glyphs: str, wght: float | None) -> dict:
    """{huruf: (larik liputan 0..1, x0, y0)} relatif ke titik kiri-baseline."""
    import numpy as np

    s = 16 if size < 40 else 6  # supersampling
    font = ImageFont.truetype(ttf, size * s)
    if wght is not None:
        font.set_variation_by_axes([wght if a["name"] in (b"Weight", "Weight") else a["default"] for a in font.get_variation_axes()])
    n, left, base = size * 2, 4, int(size * 1.4)
    cap = -font.getbbox("1" if "1" in glyphs else glyphs[0], anchor="ls")[1] / s
    vs = round(cap) / cap
    reach = min(0.06, 1.2 / size)
    out = {}
    for ch in glyphs:
        im = Image.new("L", (n * s, n * s))
        ImageDraw.Draw(im).text((left * s, base * s), ch, font=font, anchor="ls", fill=255)
        best, pick = None, None
        for sx in np.linspace(1 - reach, 1 + reach, 7):
            # Regang vertikal dan horizontal sekali, lalu geser dengan menggulung kolom.
            m = (1 / sx, 0, left * s - left * s / sx, 0, 1 / vs, base * s - base * s / vs)
            hi = np.asarray(im.transform(im.size, Image.AFFINE, m, Image.BILINEAR), dtype=float) / 255
            rows = hi.reshape(n, s, n * s).mean(1)
            for dx in range(-s // 2, s // 2):
                a = np.roll(rows, dx, 1).reshape(n, n, s).mean(2)
                score = ((a - 0.5) ** 2)[a > 0.02].sum() / max(1e-6, a.sum()) - abs(sx - 1) * 0.35
                if best is None or score > best:
                    best, pick = score, a
        a = np.where(pick < 0.02, 0, pick)
        ys, xs = np.nonzero(a)
        if len(xs) == 0:
            out[ch] = (np.zeros((0, 0)), 0, 0)
        else:
            x0, y0 = xs.min(), ys.min()
            out[ch] = (a[y0:ys.max() + 1, x0:xs.max() + 1], int(x0) - left, int(y0) - base)
    return out


def main() -> None:
    argv = sys.argv[1:]
    wght = None
    if "--wght" in argv:
        i = argv.index("--wght")
        wght = float(argv[i + 1])
        del argv[i : i + 2]
    args = [a for a in argv if a not in ("--plain-zero", "--snap")]
    ttf, size, out = args[0], int(args[1]), Path(args[2])
    glyphs = args[3] if len(args) > 3 else "0123456789%-hmd "
    if "--plain-zero" in argv:
        ttf = plain_zero(ttf)
    font = ImageFont.truetype(ttf, size)
    if wght is not None:
        axes = font.get_variation_axes()
        # Font variabel bisa punya sumbu lain; selain wght dipakai nilai default-nya.
        font.set_variation_by_axes([wght if a["name"] in (b"Weight", "Weight") else a["default"] for a in axes])
    ascent, descent = font.getmetrics()
    pad = 1

    # Ukur tiap glyph relatif ke titik kiri-baseline.
    boxes = {}
    for ch in glyphs:
        x0, y0, x1, y1 = font.getbbox(ch, anchor="ls") if ch != " " else (0, 0, 0, 0)
        boxes[ch] = (x0, y0, x1, y1)

    snap = snapped(ttf, size, glyphs, wght) if "--snap" in argv else None
    if snap:
        boxes = {ch: (x0, y0, x0 + a.shape[1], y0 + a.shape[0]) for ch, (a, x0, y0) in snap.items()}

    # Susun satu baris atlas.
    width = sum(max(1, b[2] - b[0]) + pad * 2 for b in boxes.values())
    height = ascent + descent + pad * 2
    # Coverage glyph ditulis di RGB DAN alpha (abu-abu di atas hitam transparan): converter Connect IQ
    # membaca kecerahan, jadi RGB putih penuh dengan alpha saja membuat glyph jadi tebal/kasar.
    atlas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(atlas)

    lines = []
    x = 0
    for ch in glyphs:
        x0, y0, x1, y1 = boxes[ch]
        w, h = max(0, x1 - x0), max(0, y1 - y0)
        gx, gy = x + pad, pad
        if snap and w and h:
            cov = Image.fromarray((snap[ch][0] * 255).round().astype("uint8"))
            atlas.paste(Image.merge("RGBA", (cov, cov, cov, cov)), (gx, gy))
        elif w and h:
            draw.text((gx - x0, gy - y0), ch, font=font, anchor="ls", fill=(255, 255, 255, 255))
        lines.append(
            f"char id={ord(ch)} x={gx} y={gy} width={w} height={h} "
            f"xoffset={x0} yoffset={ascent + y0} xadvance={round(font.getlength(ch))} page=0 chnl=15"
        )
        x += max(1, w) + pad * 2

    r, g, b, a = atlas.split()
    atlas = Image.merge("RGBA", (a, a, a, a))
    out.parent.mkdir(parents=True, exist_ok=True)
    png = out.with_name(out.name + "_0.png")
    atlas.save(png)
    name = font.getname()
    if wght is not None:
        name = (name[0], f"wght{wght:g}")
    fnt = [
        f'info face="{name[0]} {name[1]}" size={size} bold=0 italic=0 charset="" unicode=1 '
        f"stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0",
        f"common lineHeight={ascent + descent} base={ascent} scaleW={width} scaleH={height} "
        f"pages=1 packed=0 alphaChnl=0 redChnl=4 greenChnl=4 blueChnl=4",
        f'page id=0 file="{png.name}"',
        f"chars count={len(glyphs)}",
        *lines,
    ]
    out.with_suffix(".fnt").write_text("\n".join(fnt) + "\n", encoding="utf-8", newline="\n")
    print(f"{out.with_suffix('.fnt')} + {png.name}: {len(glyphs)} glyph, atlas {width}x{height}")


if __name__ == "__main__":
    main()
