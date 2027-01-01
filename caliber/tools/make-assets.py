"""Buat aset watch face T3 Gauge (Caliber di caliber/, Halo di halo/): bitmap font (subset) + logo monokrom.

    python caliber/tools/make-assets.py [--target caliber|halo|all] [--jbm <folder berisi JetBrainsMono-*.ttf>]
                                        [--rc <RobotoCondensed[wght].ttf>] [--logos <folder berisi claude.png, gemini.png>]

Angka: JetBrains Mono (nol polos). Teks (hari/tanggal, label): Roboto Condensed Medium (wght 500) dari font
variabel Google Fonts, karena fr165 cuma punya vektor RobotoCondensedBold/Regular. Tanpa --jbm / --rc, rilis resmi
JetBrains Mono v2.304 dan Roboto Condensed[wght] (keduanya SIL OFL 1.1) diunduh ke folder sementara. Logo monokrom
18 px dari logo resmi resolusi tinggi (URL di LOGOS.md, diunduh kalau --logos nggak diberikan) dengan filter area.
Default --target all. Butuh Pillow + fontTools.
"""
import math
import io
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
FONTS = ROOT / "caliber" / "resources" / "fonts"
DRAW = ROOT / "caliber" / "resources" / "drawables"
MAKE_FONT = ROOT / "watch" / "tools" / "make-font.py"
JBM_ZIP = "https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip"
RC_BASE = "https://github.com/google/fonts/raw/main/ofl/robotocondensed/"
RC_TTF = "RobotoCondensed%5Bwght%5D.ttf"

DIGITS = "0123456789"
ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 "
DATE_LETTERS = "".join(sorted(set("SUNMONTUEWEDTHUFRISAT" "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC")))

# Kolom kuota, sama di kedua watch face (face-shared/Column.mc): (nama resource, bobot, ukuran px, glyph).
COLUMN_SPECS = [
    ("quota", "Medium", 48, DIGITS + "-"),       # angka sisa
    ("quota3", "Medium", 38, DIGITS),            # angka sisa 3 digit (100)
    ("spent", "Medium", 30, DIGITS + ":"),       # kuota habis: jam reset jadi angka utama
    ("reset", "Medium", 21, DIGITS + ":"),       # jam reset di bawah angka
    ("tilde", "Medium", 24, "~"),                # tanda perkiraan
    ("aod", "Regular", 32, DIGITS + "-~"),       # always-on: angka sisa
    ("aodsmall", "Regular", 18, DIGITS + ":-"),  # always-on: jam reset, HR, baterai
    ("vital", "Medium", 24, DIGITS + "-"),       # HR + baterai
]
# Roboto Condensed Medium: (nama resource, ukuran px, glyph).
RC_SPECS = [
    ("date", 21, DATE_LETTERS + DIGITS + " "),   # "THU 17" / "THU 17 DEC"
    ("label", 17, ALNUM),                        # "7D 22", "EMPTY", "45M AGO", tag 4 karakter
]
RC_WGHT = 500

HL = ROOT / "halo" / "resources"
# Jam digital Halo.
HL_SPECS = [
    ("clock", "Light", 100, DIGITS),     # mode aktif
    ("clockaod", "Thin", 88, DIGITS),    # always-on: goresan tipis + sedikit lebih kecil -> piksel menyala rendah
]
LOGO_PX = 18


def jbm_dir(arg: str | None) -> Path:
    if arg:
        return Path(arg)
    tmp = Path(tempfile.mkdtemp(prefix="jbm-"))
    print(f"unduh JetBrains Mono v2.304 -> {tmp}")
    data = urllib.request.urlopen(JBM_ZIP, timeout=60).read()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for n in z.namelist():
            if n.endswith((".ttf", "OFL.txt")) and ("/ttf/" in n or n.endswith("OFL.txt")):
                target = tmp / Path(n).name
                target.write_bytes(z.read(n))
    return tmp


def rc_files(arg: str | None) -> tuple[Path, Path | None]:
    """(TTF variabel Roboto Condensed, OFL.txt atau None)."""
    if arg:
        ofl = Path(arg).with_name("OFL.txt")
        return Path(arg), (ofl if ofl.exists() else None)
    tmp = Path(tempfile.mkdtemp(prefix="rc-"))
    print(f"unduh Roboto Condensed[wght] -> {tmp}")
    ttf, ofl = tmp / "RobotoCondensed-wght.ttf", tmp / "OFL.txt"
    ttf.write_bytes(urllib.request.urlopen(RC_BASE + RC_TTF, timeout=60).read())
    ofl.write_bytes(urllib.request.urlopen(RC_BASE + "OFL.txt", timeout=60).read())
    return ttf, ofl


# Logo resmi resolusi tinggi (sama dengan watch/resources/drawables/LOGOS.md).
LOGO_URLS = {
    "claude": "https://claude.com/icon.png",
    "gemini": "https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png",
    "codex": "https://cdn.oaistatic.com/assets/apple-touch-icon-mz9nytnj.webp",
}


def generic_logo() -> Image.Image:
    """Ikon generik (heksagon tipis + titik pusat, 256x256 RGBA transparan) untuk provider lain."""
    from PIL import ImageDraw
    n = 256
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx = cy = n / 2
    r_out = n * 0.44
    w = 18  # goresan seimbang (~7% diameter), nggak lebih berat dari Claude/Gemini
    col = (230, 230, 226, 255)
    pts = [(cx + r_out * math.cos(math.radians(a - 90)), cy + r_out * math.sin(math.radians(a - 90))) for a in range(0, 360, 60)]
    for i in range(6):
        p0, p1 = pts[i], pts[(i + 1) % 6]
        d.line([p0, p1], fill=col, width=w)
        d.ellipse([p0[0] - w / 2, p0[1] - w / 2, p0[0] + w / 2, p0[1] + w / 2], fill=col)
    ri = n * 0.11
    d.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=col)
    im = im.crop(im.getbbox())
    side = max(im.size)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return sq


def official_logo(prov: str, folder: str | None) -> Image.Image:
    """Logo resmi resolusi tinggi (180/192/512 px), margin transparan dipotong lalu dijadikan persegi."""
    if prov == "other":
        return generic_logo()
    if folder:
        im = Image.open(Path(folder) / f"{prov}.png")
    else:
        print(f"unduh logo resmi {prov} -> memori")
        # Tanpa User-Agent browser, claude.com menolak urllib (403).
        req = urllib.request.Request(LOGO_URLS[prov], headers={"User-Agent": "Mozilla/5.0"})
        im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read()))
    if prov == "codex":
        # OpenAI apple-touch-icon = hitam di atas putih: balik ke putih di atas transparan murni.
        raw = im.convert("L")
        alpha = raw.point(lambda v: 0 if v >= 242 else min(255, round((242 - v) * 255 / 215)))
        im = Image.merge("RGBA", (Image.new("L", raw.size, 235), Image.new("L", raw.size, 235), Image.new("L", raw.size, 231), alpha))
    else:
        im = im.convert("RGBA")
    im = im.crop(im.getbbox())
    side = max(im.size)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return sq


def mono_logo(src: Path | Image.Image, dst: Path, size: int, level: float, resample=Image.LANCZOS, sharpen_alpha: bool = False) -> None:
    """Logo resmi -> abu-abu dengan kecerahan `level` (0..1) di atas hitam; alpha dipertahankan.
    resample=Image.BOX (rata-rata area) untuk sumber resolusi tinggi: tanpa ringing Lanczos di 14 px.
    sharpen_alpha=True menaikkan kontras alpha ringan agar ruang kosong di tengah simpul Codex tetap bersih di 14/18 px."""
    im = (src if isinstance(src, Image.Image) else Image.open(src)).convert("RGBA").resize((size, size), resample)
    r, g, b, a = im.split()
    if sharpen_alpha:
        a = a.point(lambda v: 0 if v < 28 else min(255, round((v - 28) * 255 / 195)))
    gray = Image.merge("RGB", (r, g, b)).convert("L").point(lambda v: round(max(v, 170) * level))
    out = Image.merge("RGBA", (gray, gray, gray, a))
    out.save(dst)
    print(f"{dst.relative_to(ROOT)}: {size}x{size} monokrom {level:.0%}")


def hairline_icon(dst: Path, size: int = 54) -> None:
    """Launcher icon Hairline: dua busur tipis (kiri hijau, kanan abu) dengan bead berlubang + titik dua jam
    di tengah. Digambar 8x lalu diperkecil."""
    from PIL import ImageDraw
    k = 8
    n = size * k
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse([0, 0, n - 1, n - 1], fill=(0, 0, 0, 255))
    c = n / 2
    r = n * 0.38
    w = int(n * 0.07)
    box = [c - r, c - r, c + r, c + r]
    # Sudut PIL: 0 = jam 3, searah jarum jam. Desain: kiri 202..338 (0..100%), kanan 158..22.
    arcs = ((202, 1, 0.62, (0x2E, 0xA0, 0x66, 255)), (158, -1, 0.85, (0x9A, 0x9E, 0xA4, 255)))
    for base, sgn, v, col in arcs:
        a0, a1 = sorted((base - 90, base + sgn * 136 - 90))
        d.arc(box, a0, a1, fill=(0x30, 0x30, 0x30, 255), width=w)
        f0, f1 = sorted((base - 90, base + sgn * 136 * v - 90))
        d.arc(box, f0, f1, fill=col, width=w)
        a = math.radians(base + sgn * 136 * v)
        bx, by = c + (r - w / 2) * math.sin(a), c - (r - w / 2) * math.cos(a)
        br = w * 1.0
        d.ellipse([bx - br, by - br, bx + br, by + br], fill=col)
        d.ellipse([bx - br * 0.5, by - br * 0.5, bx + br * 0.5, by + br * 0.5], fill=(0, 0, 0, 255))
    for dy in (-0.075, 0.075):
        rr = n * 0.04
        d.ellipse([c - rr, c + n * dy - rr, c + rr, c + n * dy + rr], fill=(0xF2, 0xF2, 0xEE, 255))
    im.resize((size, size), Image.LANCZOS).save(dst)
    print(f"{dst.relative_to(ROOT)}: launcher icon {size}x{size}")


def make_fonts(src: Path, rc: Path, rc_ofl: Path | None, fonts: Path, specs: list) -> None:
    fonts.mkdir(parents=True, exist_ok=True)
    for name, weight, size, glyphs in specs:
        ttf = src / f"JetBrainsMono-{weight}.ttf"
        subprocess.run([sys.executable, str(MAKE_FONT), str(ttf), str(size), str(fonts / name), glyphs, "--plain-zero"], check=True)
    for name, size, glyphs in RC_SPECS:
        subprocess.run([sys.executable, str(MAKE_FONT), str(rc), str(size), str(fonts / name), glyphs, "--wght", str(RC_WGHT)], check=True)
    if (src / "OFL.txt").exists():
        (fonts / "OFL.txt").write_bytes((src / "OFL.txt").read_bytes())
    if rc_ofl:
        (fonts / "OFL-RobotoCondensed.txt").write_bytes(rc_ofl.read_bytes())


def make_logos(logos: dict[str, Image.Image], draw: Path) -> None:
    """Logo 18 px dari logo resmi resolusi tinggi dengan filter area; kecerahan optik 4 keluarga diseimbangkan."""
    draw.mkdir(parents=True, exist_ok=True)
    for prov, lvl, dlvl, sharp in (
        ("claude", 0.92, 0.42, False),
        ("gemini", 1.0, 0.46, False),
        ("codex", 0.86, 0.38, True),
        ("other", 0.78, 0.34, False),
    ):
        mono_logo(logos[prov], draw / f"logo_{prov}_mono.png", LOGO_PX, lvl, Image.BOX, sharp)
        mono_logo(logos[prov], draw / f"logo_{prov}_dim.png", LOGO_PX, dlvl, Image.BOX, sharp)


def main() -> None:
    arg = sys.argv[sys.argv.index("--jbm") + 1] if "--jbm" in sys.argv else None
    rc_arg = sys.argv[sys.argv.index("--rc") + 1] if "--rc" in sys.argv else None
    logos = sys.argv[sys.argv.index("--logos") + 1] if "--logos" in sys.argv else None
    target = sys.argv[sys.argv.index("--target") + 1] if "--target" in sys.argv else "all"
    target = {"face": "caliber", "hairline": "halo"}.get(target, target)
    if target not in ("caliber", "halo", "all"):
        sys.exit("--target harus caliber, halo, atau all")
    src = jbm_dir(arg)
    rc, rc_ofl = rc_files(rc_arg)
    icons = {prov: official_logo(prov, logos) for prov in ("claude", "gemini", "codex", "other")}
    if target in ("caliber", "all"):
        make_fonts(src, rc, rc_ofl, FONTS, COLUMN_SPECS)
        make_logos(icons, DRAW)
    if target in ("halo", "all"):
        make_fonts(src, rc, rc_ofl, HL / "fonts", COLUMN_SPECS + HL_SPECS)
        make_logos(icons, HL / "drawables")
        hairline_icon(HL / "drawables" / "launcher_icon.png")


if __name__ == "__main__":
    main()
