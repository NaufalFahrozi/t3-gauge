#!/usr/bin/env python3
"""
Render the README hero animation (docs/media/hero.webp): 60 FPS, 2x supersampled, transparent RGBA
animated WebP showcasing T3 Gauge — the "Caliber" chronograph Watch Face (active, live quota
drain, sweeping hospital-monitor EKG, Always-On Display, touch-and-hold launch) seamlessly flowing
into the Watch App (overview, Claude detail, Gemini detail) and Critical Alert Notification.

  python docs/tools/render_hero.py                  # -> docs/media/hero.webp
  python docs/tools/render_hero.py --keys           # key screens next to simulator screenshots
  python docs/tools/check_hero.py docs/media/hero.webp <sheet.png>   # frames on dark & light backgrounds

Needs the Connect IQ SDK device files (fr165 bezel) and fonts under %APPDATA%\\Garmin\\ConnectIQ.
Watch Face fonts (JetBrains Mono plain-zero & Roboto Condensed Medium) are cached under %TEMP%.
Keep the strings in render_page_*/render_notif_screen in step with the latest simulator screenshots.
"""
import argparse
import io
import math
import os
import subprocess
import urllib.request
import zipfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parents[2]
APPDATA = Path(os.environ["APPDATA"])
BEZEL_PATH = APPDATA / "Garmin" / "ConnectIQ" / "Devices" / "fr165" / "fr165.png"
FONT_DIR = APPDATA / "Garmin" / "ConnectIQ" / "Fonts"
DRAWABLES = REPO / "watch" / "resources" / "drawables"
SCRATCH = Path(os.environ.get("TEMP", ".")) / "t3-gauge-hero"  # comparison sheets & font cache only
SCRATCH.mkdir(parents=True, exist_ok=True)
FONT_CACHE = SCRATCH / "fonts"

JBM_ZIP = "https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip"
RC_TTF_URL = "https://github.com/google/fonts/raw/main/ofl/robotocondensed/RobotoCondensed%5Bwght%5D.ttf"

# Colors from watch/source/Store.mc (Watch App)
C_OK = (0x33, 0xDD, 0x77)
C_WARN = (0xFF, 0xAA, 0x00)
C_CRIT = (0xFF, 0x40, 0x40)
C_TEXT = (0xFF, 0xFF, 0xFF)
C_TEXT2 = (0xAA, 0xAA, 0xAA)
C_LABEL = (0x88, 0x88, 0x88)
C_DIV = (0x55, 0x55, 0x55)
C_TRACK = (0x38, 0x38, 0x38)
C_EMPTY = (0xA0, 0x22, 0x22)  # jalur kuota habis (sisa 0%)

# Colors from caliber/source/T3FaceView.mc ("Caliber" Watch Face)
WF_RH = (0xF2, 0xF2, 0xEE)        # rhodium
WF_TC = (0xD9, 0x77, 0x57)        # terakota
WF_HC = (0xA8, 0xAC, 0xB2)        # jarum subdial
WF_OK = (0x2E, 0xA0, 0x66)        # level ok (> 30%)
WF_WARN = (0xE5, 0xA2, 0x3D)      # level warn (11..30%)
WF_CRIT = (0xE5, 0x48, 0x4D)      # level crit (<= 10%)
WF_DA_OK = (0x26, 0x82, 0x55)     # busur AOD ok (slightly lifted for 380px WebP legibility)
WF_DA_WARN = (0x98, 0x6C, 0x2A)   # busur AOD warn
WF_DA_CRIT = (0x9E, 0x35, 0x39)   # busur AOD crit
WF_ECG_TAIL = (0x5A, 0x32, 0x27)  # gelombang jantung: ekor
WF_ECG_MID = (0x98, 0x52, 0x3E)   # gelombang jantung: tengah
WF_ECG_HEAD = (0xD9, 0x77, 0x57)  # gelombang jantung: kepala
WF_ECG_DOT = (0xF6, 0xCE, 0xBF)   # gelombang jantung: titik
WF_SUB_BG = (0x0B, 0x0C, 0x0E)
WF_SUB_RIM = (0x32, 0x36, 0x3C)
WF_GUILLOCHE = (0x15, 0x17, 0x1A)
WF_TRACK = (0x20, 0x22, 0x26)
WF_CRIT_ZONE = (0x4A, 0x17, 0x19)
WF_NUM = (0xED, 0xED, 0xEA)

# Ecg.BEAT from caliber/source/Ecg.mc: (u, v) pairs in one heartbeat
ECG_BEAT = [
    (0.00, 0.00), (0.18, 0.00), (0.24, -0.20), (0.30, 0.00),
    (0.40, 0.00), (0.44, 0.15), (0.50, -1.00), (0.56, 0.45),
    (0.60, 0.00), (0.72, 0.00), (0.82, -0.25), (0.92, 0.00), (1.00, 0.00),
]

SS = 2  # 2x supersampling
OLED = 390
OLED_SS = OLED * SS  # 780x780
C = 195

FPS = 60
DURATION_S = 9.6
TOTAL_FRAMES = int(round(FPS * DURATION_S))  # 576
OUT_W = 380


def left_of(p: float) -> int:
    """Persen sisa dari persen terpakai, dibulatkan seperti yang tampil."""
    return 100 - int(round(max(0.0, min(100.0, p))))


def track_color(p: float) -> tuple[int, int, int]:
    return C_EMPTY if p >= 99.5 else C_TRACK


def ease_in_out_cubic(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 4 * x * x * x if x < 0.5 else 1 - pow(-2 * x + 2, 3) / 2


def ease_out_cubic(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 1 - pow(1 - x, 3)


def ease_out_back(x: float) -> float:
    x = max(0.0, min(1.0, x))
    c1 = 1.70158
    c3 = c1 + 1.0
    return 1.0 + c3 * pow(x - 1.0, 3) + c1 * pow(x - 1.0, 2)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_rgb(c1: tuple[int, int, int], c2: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    return (
        int(round(lerp(c1[0], c2[0], t))),
        int(round(lerp(c1[1], c2[1], t))),
        int(round(lerp(c1[2], c2[2], t))),
    )


def smooth_level_color(p: float) -> tuple[int, int, int]:
    """App level color from percent USED p (0..100)."""
    if p < 68.5:
        return C_OK
    if p < 71.0:
        return lerp_rgb(C_OK, C_WARN, (p - 68.5) / 2.5)
    if p < 88.5:
        return C_WARN
    if p < 91.0:
        return lerp_rgb(C_WARN, C_CRIT, (p - 88.5) / 2.5)
    return C_CRIT


def wf_level_color(left_pct: float) -> tuple[int, int, int]:
    """Watch face level color from percent LEFT (0..100), smooth across 30% and 10%."""
    if left_pct > 31.5:
        return WF_OK
    if left_pct > 29.0:
        return lerp_rgb(WF_WARN, WF_OK, (left_pct - 29.0) / 2.5)
    if left_pct > 11.5:
        return WF_WARN
    if left_pct > 9.0:
        return lerp_rgb(WF_CRIT, WF_WARN, (left_pct - 9.0) / 2.5)
    return WF_CRIT


def wf_needle_color(left_pct: float) -> tuple[int, int, int]:
    if left_pct > 31.5:
        return WF_HC
    if left_pct > 29.0:
        return lerp_rgb(WF_WARN, WF_HC, (left_pct - 29.0) / 2.5)
    return wf_level_color(left_pct)


def wf_num_color(left_pct: float) -> tuple[int, int, int]:
    if left_pct > 31.5:
        return WF_NUM
    if left_pct > 29.0:
        return lerp_rgb(WF_WARN, WF_NUM, (left_pct - 29.0) / 2.5)
    return wf_level_color(left_pct)


def wf_aod_arc_color(left_pct: float) -> tuple[int, int, int]:
    if left_pct <= 10.0:
        return WF_DA_CRIT
    if left_pct <= 30.0:
        return WF_DA_WARN
    return WF_DA_OK


def session_color(p: float) -> tuple[int, int, int]:
    return smooth_level_color(p) if p >= 68.5 else C_TEXT


def week_color(p: float) -> tuple[int, int, int]:
    return smooth_level_color(p) if p >= 68.5 else C_TEXT2


def reset_color(p: float) -> tuple[int, int, int]:
    return smooth_level_color(p) if p >= 68.5 else C_TEXT2


def _strip_zero_dot(src_ttf: Path, dst_ttf: Path) -> None:
    """Strip inner dot contour of 'zero' glyph in JetBrains Mono (same as watch/tools/make-font.py)."""
    from fontTools.pens.boundsPen import BoundsPen
    from fontTools.pens.recordingPen import RecordingPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib import TTFont

    f = TTFont(str(src_ttf))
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

    if len(contours) == 3:
        pen = TTGlyphPen(gs)
        for c in sorted(contours, key=area)[1:]:
            for op, args in c:
                getattr(pen, op)(*args)
        f["glyf"]["zero"] = pen.glyph()
    f.save(str(dst_ttf))


def ensure_watchface_fonts() -> tuple[Path, Path, Path | None]:
    """Return (jbm_medium, jbm_regular, rc_variable_or_None), cached in %TEMP%\\t3-gauge-hero\\fonts."""
    FONT_CACHE.mkdir(parents=True, exist_ok=True)
    jbm_med = FONT_CACHE / "JetBrainsMono-Medium-plain0.ttf"
    jbm_reg = FONT_CACHE / "JetBrainsMono-Regular-plain0.ttf"
    rc_var = FONT_CACHE / "RobotoCondensed-wght.ttf"

    if not (jbm_med.exists() and jbm_reg.exists()):
        try:
            print("Caching JetBrains Mono v2.304 (plain-zero) ->", FONT_CACHE)
            data = urllib.request.urlopen(JBM_ZIP, timeout=60).read()
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for weight, target in (("Medium", jbm_med), ("Regular", jbm_reg)):
                    member = next(n for n in z.namelist() if n.endswith(f"/JetBrainsMono-{weight}.ttf"))
                    raw_path = FONT_CACHE / f"JetBrainsMono-{weight}.ttf"
                    raw_path.write_bytes(z.read(member))
                    try:
                        _strip_zero_dot(raw_path, target)
                    except Exception:
                        target.write_bytes(raw_path.read_bytes())
        except Exception as exc:
            print("Warning: JetBrains Mono download failed, using Consolas fallback:", exc)
            jbm_med = Path(r"C:\Windows\Fonts\consolab.ttf")
            jbm_reg = Path(r"C:\Windows\Fonts\consola.ttf")

    if not rc_var.exists():
        try:
            print("Caching Roboto Condensed[wght] ->", FONT_CACHE)
            rc_var.write_bytes(urllib.request.urlopen(RC_TTF_URL, timeout=60).read())
        except Exception as exc:
            print("Warning: Roboto Condensed[wght] download failed, using SDK fallback:", exc)
            rc_var = None

    return jbm_med, jbm_reg, rc_var


def _make_mono_logo_ss(src_path: Path, size_1x: int, level: float) -> Image.Image:
    """Create crisp 2x supersampled monochrome logo matching caliber/tools/make-assets.py."""
    im = Image.open(src_path).convert("RGBA").resize((size_1x * SS, size_1x * SS), Image.Resampling.LANCZOS)
    r, g, b, a = im.split()
    gray = Image.merge("RGB", (r, g, b)).convert("L").point(lambda v: min(255, round(max(v, 170) * level)))
    return Image.merge("RGBA", (gray, gray, gray, a))


def clean_bezel() -> tuple[Image.Image, tuple[int, int, int, int]]:
    """Load fr165.png, floodfill exterior white + decontaminate, and clean inner aperture rim."""
    raw = Image.open(BEZEL_PATH).convert("RGBA")
    arr = np.array(raw)
    h, w = arr.shape[:2]
    rgb = arr[:, :, :3].astype(np.float32)

    white_mask = ((rgb[:, :, 0] >= 244) & (rgb[:, :, 1] >= 244) & (rgb[:, :, 2] >= 244)).astype(np.uint8) * 255
    ff = np.zeros((h + 2, w + 2), np.uint8)
    for seed in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if white_mask[seed[1], seed[0]] == 255:
            cv2.floodFill(white_mask, ff, seed, 128, flags=4)
    ext = (white_mask == 128)

    alpha = arr[:, :, 3].astype(np.float32)
    alpha[ext] = 0.0

    # Decontaminate exterior 1-2px anti-aliased edge
    dil = cv2.dilate(ext.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=1).astype(bool)
    band = dil & (~ext) & (alpha > 0)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    blend = band & (lum > 105)
    a_frac = np.clip((255.0 - lum) / (255.0 - 55.0), 0.05, 1.0)
    alpha[blend] = a_frac[blend] * 255.0
    for c in range(3):
        ch = rgb[:, :, c]
        decontam = np.clip((ch - (1.0 - a_frac) * 255.0) / np.maximum(a_frac, 0.12), 0.0, 255.0)
        rgb[:, :, c] = np.where(blend, decontam, ch)

    arr[:, :, :3] = rgb.astype(np.uint8)
    arr[:, :, 3] = alpha.astype(np.uint8)

    hole = (np.array(raw)[:, :, 3] == 0)
    hy, hx = np.where(hole)
    ax0, ay0, ax1, ay1 = int(hx.min()), int(hy.min()), int(hx.max()) + 1, int(hy.max()) + 1

    # Tightly crop bezel to non-transparent watch silhouette so hero displays full-bleed
    nz_y, nz_x = np.where(arr[:, :, 3] > 8)
    bx0, by0, bx1, by1 = int(nz_x.min()), int(nz_y.min()), int(nz_x.max()) + 1, int(nz_y.max()) + 1
    cropped = Image.fromarray(arr[by0:by1, bx0:bx1], mode="RGBA")
    aperture = (ax0 - bx0, ay0 - by0, ax1 - bx0, ay1 - by0)
    return cropped, aperture


class Assets:
    def __init__(self, font_scale: float = 0.88):
        bold_ttf = str(FONT_DIR / "RobotoCondensed-Bold.ttf")
        reg_ttf = str(FONT_DIR / "RobotoCondensed-Regular.ttf")
        roboto_reg = str(FONT_DIR / "Roboto-Regular.ttf")

        def sz(px: int) -> int:
            return max(10, int(round(px * font_scale * SS)))

        # App fonts
        self.f_big = ImageFont.truetype(bold_ttf, sz(38))
        self.f_val = ImageFont.truetype(bold_ttf, sz(32))
        self.f_title = ImageFont.truetype(bold_ttf, sz(28))
        self.f_num = ImageFont.truetype(reg_ttf, sz(25))
        self.f_lbl = ImageFont.truetype(reg_ttf, sz(23))
        self.f_foot = ImageFont.truetype(reg_ttf, sz(20))
        self.f_notif_title = ImageFont.truetype(roboto_reg, int(round(37 * SS)))

        # Watch Face "Caliber" fonts
        jbm_med, jbm_reg, rc_var = ensure_watchface_fonts()
        self.wf_quota = ImageFont.truetype(str(jbm_med), 24 * SS)
        self.wf_quota3 = ImageFont.truetype(str(jbm_med), 21 * SS)
        self.wf_hr = ImageFont.truetype(str(jbm_med), 22 * SS)
        self.wf_batt = ImageFont.truetype(str(jbm_med), 20 * SS)
        self.wf_aod = ImageFont.truetype(str(jbm_reg), 18 * SS)
        self.wf_aod_hr = ImageFont.truetype(str(jbm_reg), 20 * SS)

        def load_rc_med(px: int) -> ImageFont.FreeTypeFont:
            if rc_var is not None and rc_var.exists():
                f = ImageFont.truetype(str(rc_var), px * SS)
                try:
                    axes = f.get_variation_axes()
                    f.set_variation_by_axes([500.0 if a["name"] in (b"Weight", "Weight") else a["default"] for a in axes])
                except Exception:
                    pass
                return f
            return ImageFont.truetype(reg_ttf, px * SS)

        self.wf_date = load_rc_med(15)
        self.wf_lbl = load_rc_med(12)

        # App logos
        def load_logo(name: str) -> Image.Image:
            im = Image.open(DRAWABLES / name).convert("RGBA")
            return im.resize((im.width * SS, im.height * SS), Image.Resampling.LANCZOS)

        self.logo_claude_big = load_logo("logo_claude_48.png")
        self.logo_gemini_big = load_logo("logo_gemini_48.png")
        self.logo_claude_sm = load_logo("logo_claude.png")
        self.logo_gemini_sm = load_logo("logo_gemini.png")

        # Watch Face monochrome logos (2x SS directly from official 48px sources, matching make-assets.py)
        self.wf_logo_claude = _make_mono_logo_ss(DRAWABLES / "logo_claude_48.png", 18, 0.80)
        self.wf_logo_gemini = _make_mono_logo_ss(DRAWABLES / "logo_gemini_48.png", 18, 0.96)

        notif_im = Image.open(DRAWABLES / "notif_claude_crit.png").convert("RGBA")
        self.notif_icon = notif_im.resize((85 * SS, 85 * SS), Image.Resampling.LANCZOS)

        self.oled_mask_ss = Image.new("L", (OLED_SS, OLED_SS), 0)
        ImageDraw.Draw(self.oled_mask_ss).ellipse((0, 0, OLED_SS - 1, OLED_SS - 1), fill=255)


# ---------------------------------------------------------------------------
# Analytical SDF primitives (2x supersampled, zero-seam anti-aliasing)
# ---------------------------------------------------------------------------

def draw_circle_sdf(buf: np.ndarray, cx: float, cy: float, r: float, w: float,
                    color: tuple[int, int, int], alpha: float = 1.0):
    """Analytical SDF thin circle outline directly into RGBA uint8 buffer."""
    cxs, cys, rs, ws = cx * SS, cy * SS, r * SS, w * SS
    half_w = ws / 2.0
    pad = int(math.ceil(rs + half_w + 3))
    x0 = max(0, int(cxs) - pad)
    x1 = min(OLED_SS, int(cxs) + pad + 1)
    y0 = max(0, int(cys) - pad)
    y1 = min(OLED_SS, int(cys) + pad + 1)

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dist = np.hypot(xx - cxs, yy - cys)
    d = np.abs(dist - rs) - half_w
    cov = np.clip(0.5 - d / 1.2, 0.0, 1.0) * alpha

    roi = buf[y0:y1, x0:x1, :3].astype(np.float32)
    col = np.array(color, dtype=np.float32)
    roi = roi * (1.0 - cov[..., None]) + col * cov[..., None]
    buf[y0:y1, x0:x1, :3] = np.clip(np.rint(roi), 0, 255).astype(np.uint8)


def draw_disc_sdf(buf: np.ndarray, cx: float, cy: float, r: float,
                  color: tuple[int, int, int], alpha: float = 1.0):
    """Analytical SDF filled disc directly into RGBA uint8 buffer."""
    cxs, cys, rs = cx * SS, cy * SS, r * SS
    pad = int(math.ceil(rs + 3))
    x0 = max(0, int(cxs) - pad)
    x1 = min(OLED_SS, int(cxs) + pad + 1)
    y0 = max(0, int(cys) - pad)
    y1 = min(OLED_SS, int(cys) + pad + 1)

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dist = np.hypot(xx - cxs, yy - cys)
    cov = np.clip(0.5 - (dist - rs) / 1.2, 0.0, 1.0) * alpha

    roi = buf[y0:y1, x0:x1, :3].astype(np.float32)
    col = np.array(color, dtype=np.float32)
    roi = roi * (1.0 - cov[..., None]) + col * cov[..., None]
    buf[y0:y1, x0:x1, :3] = np.clip(np.rint(roi), 0, 255).astype(np.uint8)


def draw_arc_270_sdf(buf: np.ndarray, cx: float, cy: float, r: float, w: float,
                     p0: float, p1: float, color: tuple[int, int, int], alpha: float = 1.0):
    """
    Analytical SDF 270-degree subdial arc (0% = 225 deg, 100% = 495/135 deg, clockwise).
    Matches Geo.subAngle() and T3FaceView.arc() with razor-sharp flat-cap anti-aliasing.
    """
    if p1 <= p0 + 1e-4 or alpha <= 1e-4:
        return
    cxs, cys, rs, ws = cx * SS, cy * SS, r * SS, w * SS
    half_w = ws / 2.0
    pad = int(math.ceil(rs + half_w + 4))
    x0 = max(0, int(cxs) - pad)
    x1 = min(OLED_SS, int(cxs) + pad + 1)
    y0 = max(0, int(cys) - pad)
    y1 = min(OLED_SS, int(cys) + pad + 1)

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx = xx - cxs
    dy = yy - cys
    dist = np.hypot(dx, dy)

    # Design clockwise angle from 12 o'clock [0, 360), shifted so 0% (225 deg) -> 0 deg
    # and discontinuity sits at 6 o'clock (middle of open 90-deg bottom mouth, -45 / +315 deg).
    ang_design = (np.degrees(np.arctan2(dx, -dy)) + 360.0) % 360.0
    ang_rel = ((ang_design - 225.0 + 45.0) % 360.0) - 45.0

    a0 = 2.7 * max(0.0, min(100.0, p0))
    a1 = 2.7 * max(0.0, min(100.0, p1))

    d_rad = np.abs(dist - rs) - half_w
    d_ang = np.maximum(a0 - ang_rel, ang_rel - a1) * (math.pi / 180.0) * np.maximum(dist, 1.0)
    d_arc = np.maximum(d_rad, d_ang)
    cov = np.clip(0.5 - d_arc / 1.2, 0.0, 1.0) * alpha

    roi = buf[y0:y1, x0:x1, :3].astype(np.float32)
    col = np.array(color, dtype=np.float32)
    roi = roi * (1.0 - cov[..., None]) + col * cov[..., None]
    buf[y0:y1, x0:x1, :3] = np.clip(np.rint(roi), 0, 255).astype(np.uint8)


def draw_ring_sdf(buf: np.ndarray, cx: int, cy: int, r: int, w: int, p: float, color: tuple[int, int, int]):
    """
    Analytical signed-distance-field annular sector + rounded caps directly into RGBA uint8 buffer
    (OLED_SS x OLED_SS x 4). Used by Watch App Page 1 concentric rings.
    """
    cxs, cys, rs, ws = float(cx * SS), float(cy * SS), float(r * SS), float(w * SS)
    half_w = ws / 2.0
    pad = int(math.ceil(rs + half_w + 4))
    x0 = max(0, int(cxs) - pad)
    x1 = min(OLED_SS, int(cxs) + pad + 1)
    y0 = max(0, int(cys) - pad)
    y1 = min(OLED_SS, int(cys) + pad + 1)

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx = xx - cxs
    dy = yy - cys
    dist = np.hypot(dx, dy)

    d_track = np.abs(dist - rs) - half_w
    cov_track = np.clip(0.5 - d_track / 1.2, 0.0, 1.0)

    roi = buf[y0:y1, x0:x1, :3].astype(np.float32)
    tr = np.array(track_color(p), dtype=np.float32)
    roi = roi * (1.0 - cov_track[..., None]) + tr * cov_track[..., None]

    left = 0.0 if p >= 99.5 else 100.0 - p
    if left > 0.0:
        if left >= 99.95:
            cov_arc = cov_track
        else:
            sweep_deg = (left * 360.0) / 100.0
            sweep_rad = math.radians(sweep_deg)
            ang = (np.degrees(np.arctan2(dx, -dy)) + 360.0) % 360.0
            in_sec = ang <= sweep_deg
            d_sec = np.where(in_sec, d_track, 1e6)

            cap_r = (ws - 1.5) / 2.0
            d_cap0 = np.hypot(dx, dy + rs) - cap_r
            e1x = rs * math.sin(sweep_rad)
            e1y = -rs * math.cos(sweep_rad)
            d_cap1 = np.hypot(dx - e1x, dy - e1y) - cap_r

            d_arc = np.minimum(d_sec, np.minimum(d_cap0, d_cap1))
            cov_arc = np.clip(0.5 - d_arc / 1.2, 0.0, 1.0)

        col = np.array(color, dtype=np.float32)
        roi = roi * (1.0 - cov_arc[..., None]) + col * cov_arc[..., None]

    buf[y0:y1, x0:x1, :3] = np.clip(np.rint(roi), 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# Watch Face "Caliber" geometry & renderer
# ---------------------------------------------------------------------------

def _rect_poly_ss(cx: float, cy: float, deg: float, r0: float, r1: float, hw: float) -> list[tuple[float, float]]:
    a = math.radians(deg)
    dx, dy = math.sin(a), -math.cos(a)
    nx, ny = -dy * hw, dx * hw
    return [
        ((cx + dx * r0 - nx) * SS, (cy + dy * r0 - ny) * SS),
        ((cx + dx * r1 - nx) * SS, (cy + dy * r1 - ny) * SS),
        ((cx + dx * r1 + nx) * SS, (cy + dy * r1 + ny) * SS),
        ((cx + dx * r0 + nx) * SS, (cy + dy * r0 + ny) * SS),
    ]


def _needle_poly_ss(cx: float, cy: float, deg: float, length: float, tail: float, hw: float, tip_hw: float = 0.6) -> list[tuple[float, float]]:
    a = math.radians(deg)
    dx, dy = math.sin(a), -math.cos(a)
    bx, by = cx - dx * tail, cy - dy * tail
    tx, ty = cx + dx * length, cy + dy * length
    return [
        ((bx - dy * hw) * SS, (by + dx * hw) * SS),
        ((tx - dy * tip_hw) * SS, (ty + dx * tip_hw) * SS),
        ((tx + dy * tip_hw) * SS, (ty - dx * tip_hw) * SS),
        ((bx + dy * hw) * SS, (by - dx * hw) * SS),
    ]


def _sub_angle(pct: float) -> float:
    return 225.0 + 270.0 * pct / 100.0


def _tracked_width_ss(font: ImageFont.FreeTypeFont, text: str, tracking_1x: float) -> float:
    if not text:
        return 0.0
    total = sum(font.getlength(ch) for ch in text)
    if len(text) > 1:
        total += tracking_1x * SS * (len(text) - 1)
    return total


def _draw_tracked_at(d: ImageDraw.ImageDraw, x_ss: float, baseline_1x: float,
                     font: ImageFont.FreeTypeFont, text: str,
                     color: tuple[int, int, int], tracking_1x: float) -> float:
    cur = x_ss
    by = baseline_1x * SS
    for ch in text:
        d.text((cur, by), ch, font=font, fill=color + (255,), anchor="ls")
        cur += font.getlength(ch) + tracking_1x * SS
    return cur


def _draw_tracked_center(d: ImageDraw.ImageDraw, cx_1x: float, baseline_1x: float,
                         font: ImageFont.FreeTypeFont, segs: list[tuple[str, tuple[int, int, int]]],
                         tracking_1x: float) -> None:
    full = "".join(s for s, _ in segs)
    total_w = _tracked_width_ss(font, full, tracking_1x)
    cur = cx_1x * SS - total_w / 2.0
    for s, col in segs:
        cur = _draw_tracked_at(d, cur, baseline_1x, font, s, col, tracking_1x)


def _build_ecg_samples(x0: float, width: float, y: float, amp: float, beats: int, steps: int = 160) -> list[tuple[float, float, float]]:
    """Pre-sample the Ecg.mc polyline densely as [(f, x_ss, y_ss), ...] for smooth 60 FPS phosphor sweep."""
    raw = []
    bw = width / beats
    for k in range(beats):
        for i, (u, v) in enumerate(ECG_BEAT):
            if (k > 0 and i == 0) or (beats > 1 and i in (1, 2)):
                continue
            raw.append((x0 + k * bw + u * bw, y + v * amp))

    # Build piecewise-linear lookup by x in [x0, x0 + width]
    samples = []
    j = 0
    for s in range(steps + 1):
        f = s / steps
        x = x0 + f * width
        while j < len(raw) - 2 and raw[j + 1][0] < x:
            j += 1
        ax, ay = raw[j]
        bx, by = raw[j + 1]
        frac = 0.0 if bx <= ax else max(0.0, min(1.0, (x - ax) / (bx - ax)))
        yy = ay + (by - ay) * frac
        samples.append((f, x * SS, yy * SS))
    return samples


class WatchFaceRenderer:
    """Pre-renders static Caliber dial elements at 2x SS and renders dynamic 60 FPS frames."""

    def __init__(self, assets: Assets, dow: str = "THU", day: str = "17", hr: int = 78, batt: int = 84):
        self.assets = assets
        self.dow = dow
        self.day = day
        self.hr = hr
        self.batt = batt
        self.ecg_samples = _build_ecg_samples(C - 36.0, 72.0, 114.0, 10.0, 2 if hr >= 75 else 1, steps=180)
        self.static_bg = self._build_static_bg()

    def _build_static_bg(self) -> np.ndarray:
        buf = np.zeros((OLED_SS, OLED_SS, 4), dtype=np.uint8)
        buf[:, :, 3] = 255

        # Outer rehaut ring (SDF)
        draw_circle_sdf(buf, C, C, 193.0, 1.0, (0x22, 0x22, 0x22))

        # Both subdial bases, rims, 4 guilloche rings, 270-deg track & critical zone (SDF)
        for sx in (106, 284):
            draw_disc_sdf(buf, sx, C, 60.0, WF_SUB_BG)
            draw_circle_sdf(buf, sx, C, 60.0, 2.0, WF_SUB_RIM)
            for k in range(4):
                draw_circle_sdf(buf, sx, C, 14.0 + k * 7.0, 1.0, WF_GUILLOCHE)
            draw_arc_270_sdf(buf, sx, C, 55.0, 3.5, 0.0, 100.0, WF_TRACK)
            draw_arc_270_sdf(buf, sx, C, 55.0, 3.5, 0.0, 10.0, WF_CRIT_ZONE)

        im = Image.fromarray(buf, mode="RGBA")
        d = ImageDraw.Draw(im)

        # Minute track (60 ticks excluding 5-min positions)
        for i in range(60):
            if i % 5 != 0:
                d.polygon(_rect_poly_ss(C, C, i * 6.0, 184.0, 190.0, 0.60), fill=(0x68, 0x68, 0x68, 255))

        # Flat hour indices (skip 3 & 9, shorter at 6)
        for hh in range(1, 12):
            if hh not in (3, 9):
                r0 = 172.0 if hh == 6 else 166.0
                d.polygon(_rect_poly_ss(C, C, hh * 30.0, r0, 183.0, 1.75), fill=(0xD8, 0xD8, 0xD4, 255))

        # Double 12 o'clock index + terracotta pip
        d.polygon(_rect_poly_ss(C, C, -2.2, 160.0, 183.0, 1.5), fill=(0xD8, 0xD8, 0xD4, 255))
        d.polygon(_rect_poly_ss(C, C, 2.2, 160.0, 183.0, 1.5), fill=(0xD8, 0xD8, 0xD4, 255))

        # Subdial 11 precision ticks (every 10%)
        for sx in (106, 284):
            for i in range(11):
                big = (i % 5 == 0)
                a = _sub_angle(i * 10.0)
                col = (0x6E, 0x24, 0x27) if i == 1 else ((0x80, 0x80, 0x80) if big else (0x4A, 0x4A, 0x4A))
                r0 = 60.0 - (17.0 if big else 13.0)
                hw = 0.80 if big else 0.55
                d.polygon(_rect_poly_ss(sx, C, a, r0, 51.0, hw), fill=col + (255,))

        # Monochrome subdial logos (centered at x=106/284, y_top=C-37=158)
        im.alpha_composite(self.assets.wf_logo_claude, ((106 - 9) * SS, (C - 37) * SS))
        im.alpha_composite(self.assets.wf_logo_gemini, ((284 - 9) * SS, (C - 37) * SS))

        # Top block: THU 17 + 78 BPM
        _draw_tracked_center(d, C, 66.0, self.assets.wf_date, [(self.dow + " ", (0x9C, 0xA0, 0xA6)), (self.day, WF_RH)], 2.0)

        hv = str(self.hr)
        w1 = self.assets.wf_hr.getlength(hv)
        w2 = _tracked_width_ss(self.assets.wf_lbl, "BPM", 1.6)
        x_hr = C * SS - (w1 + 5.0 * SS + w2) / 2.0
        d.text((x_hr, 96.0 * SS), hv, font=self.assets.wf_hr, fill=(0xDC, 0xDB, 0xD6, 255), anchor="ls")
        _draw_tracked_at(d, x_hr + w1 + 5.0 * SS, 96.0, self.assets.wf_lbl, "BPM", (0x8E, 0x8A, 0x86), 1.6)

        # Bottom block: 10-bar battery meter + 84 + PWR
        lit = min(10, max(1 if self.batt > 0 else 0, (self.batt + 5) // 10))
        x0 = C - 36.0
        for i in range(10):
            lead = (i == lit - 1)
            hh = 10.0 if lead else 7.0
            col = (0xC8, 0xCC, 0xD2) if lead else ((0x7C, 0x81, 0x88) if i < lit else (0x2E, 0x32, 0x3A))
            bx = x0 + i * 7.6
            d.rounded_rectangle(
                (bx * SS, (282.0 - hh / 2.0) * SS, (bx + 3.6) * SS, (282.0 + hh / 2.0) * SS),
                radius=0.5 * SS,
                fill=col + (255,),
            )
        d.text((C * SS, 311.0 * SS), str(self.batt), font=self.assets.wf_batt, fill=(0xB4, 0xB8, 0xBE, 255), anchor="ms")
        _draw_tracked_center(d, C, 330.0, self.assets.wf_lbl, [("PWR", (0x85, 0x89, 0x90))], 2.4)

        out = np.array(im)
        # Terracotta 12 o'clock pip as SDF disc for crisp sub-pixel roundness
        draw_disc_sdf(out, C, C - 188.0, 2.0, WF_TC)
        return out

    def _draw_sweeping_ecg(self, im: Image.Image, sweep_phase: float) -> None:
        """Draw live sweeping hospital-monitor EKG wave with phosphor head glow."""
        overlay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(overlay)
        pts = self.ecg_samples
        head_f = sweep_phase % 1.0

        # Draw segments colored by wrap-around distance behind sweep head
        for i in range(1, len(pts)):
            f_mid = 0.5 * (pts[i - 1][0] + pts[i][0])
            dist_behind = (head_f - f_mid) % 1.0
            if dist_behind > 0.90:
                # Freshly erased sweep gap just ahead of beam
                continue
            if dist_behind < 0.06:
                t = dist_behind / 0.06
                col = lerp_rgb(WF_ECG_DOT, WF_ECG_HEAD, t)
                w = int(round(2.35 * SS))
                a = 255
            elif dist_behind < 0.30:
                t = (dist_behind - 0.06) / 0.24
                col = lerp_rgb(WF_ECG_HEAD, WF_ECG_MID, t * 0.45)
                w = int(round(2.1 * SS))
                a = 255
            elif dist_behind < 0.68:
                t = (dist_behind - 0.30) / 0.38
                col = lerp_rgb(WF_ECG_MID, WF_ECG_TAIL, t)
                w = int(round(1.5 * SS))
                a = int(round(lerp(250, 210, t)))
            else:
                t = (dist_behind - 0.68) / 0.22
                col = WF_ECG_TAIL
                w = int(round(1.25 * SS))
                a = int(round(lerp(210, 55, t)))
            d.line((pts[i - 1][1], pts[i - 1][2], pts[i][1], pts[i][2]), fill=col + (a,), width=w)

        # Evaluate exact sweep head coordinates along polyline
        idx_f = head_f * (len(pts) - 1)
        idx0 = min(len(pts) - 2, int(idx_f))
        frac = idx_f - idx0
        hx = lerp(pts[idx0][1], pts[idx0 + 1][1], frac)
        hy = lerp(pts[idx0][2], pts[idx0 + 1][2], frac)

        # Soft phosphor halo + bright head dot
        for gr, ga, gc in ((5.0 * SS, 42, WF_ECG_HEAD), (3.4 * SS, 105, WF_ECG_HEAD), (2.2 * SS, 255, WF_ECG_DOT)):
            d.ellipse((hx - gr, hy - gr, hx + gr, hy + gr), fill=gc + (ga,))

        im.alpha_composite(overlay)

    def render_active(self, claude_left: float, gemini_left: float,
                      h: int, m: int, sec: float | None,
                      ecg_phase: float, claude_week_dot: float = 0.0) -> Image.Image:
        """Render active Caliber watch face at 2x SS."""
        buf = self.static_bg.copy()

        # Analytical SDF 270-deg value arcs
        if claude_left > 0.0:
            draw_arc_270_sdf(buf, 106, C, 55.0, 3.5, 0.0, claude_left, wf_level_color(claude_left))
        if gemini_left > 0.0:
            draw_arc_270_sdf(buf, 284, C, 55.0, 3.5, 0.0, gemini_left, wf_level_color(gemini_left))

        im = Image.fromarray(buf, mode="RGBA")
        d = ImageDraw.Draw(im)

        # Subdial needles, hubs, numbers, and optional weekly critical dot
        for sx, val, wdot in ((106, claude_left, claude_week_dot), (284, gemini_left, 0.0)):
            d.polygon(
                _needle_poly_ss(sx, C, _sub_angle(val), 44.0, 9.0, 2.2, tip_hw=0.6),
                fill=wf_needle_color(val) + (255,),
            )
            r_hub, r_in = 3.2 * SS, 1.2 * SS
            d.ellipse((sx * SS - r_hub, C * SS - r_hub, sx * SS + r_hub, C * SS + r_hub), fill=WF_HC + (255,))
            d.ellipse((sx * SS - r_in, C * SS - r_in, sx * SS + r_in, C * SS + r_in), fill=(0, 0, 0, 255))

            txt = str(int(round(max(0.0, min(100.0, val)))))
            font = self.assets.wf_quota3 if len(txt) >= 3 else self.assets.wf_quota
            d.text((sx * SS, (C + 43) * SS), txt, font=font, fill=wf_num_color(val) + (255,), anchor="ms")

            if wdot > 0.01:
                sc = ease_out_back(wdot)
                # On the subdial's vertical axis, right under the needle pivot (drawSub in T3FaceView.mc).
                dx = sx * SS
                dy = (C + 14) * SS
                r_bg = 4.5 * SS * sc
                r_fg = 3.5 * SS * sc
                d.ellipse((dx - r_bg, dy - r_bg, dx + r_bg, dy + r_bg), fill=WF_SUB_BG + (255,))
                d.ellipse((dx - r_fg, dy - r_fg, dx + r_fg, dy + r_fg), fill=WF_CRIT + (255,))

        # Live sweeping hospital-monitor EKG wave
        self._draw_sweeping_ecg(im, ecg_phase)

        # Block hands H3: 3px black halo + rhodium body + 10px terracotta cursor tip on minute hand
        h_deg = ((h % 12) + m / 60.0) * 30.0
        m_deg = m * 6.0

        # Hour hand
        d.polygon(_rect_poly_ss(C, C, h_deg, 0.0, 98.0, 6.25), fill=(0, 0, 0, 255))
        d.polygon(_rect_poly_ss(C, C, h_deg, 0.0, 95.0, 3.25), fill=WF_RH + (255,))

        # Minute hand + terracotta tip
        d.polygon(_rect_poly_ss(C, C, m_deg, 0.0, 171.0, 5.0), fill=(0, 0, 0, 255))
        d.polygon(_rect_poly_ss(C, C, m_deg, 0.0, 168.0, 2.0), fill=WF_RH + (255,))
        d.polygon(_rect_poly_ss(C, C, m_deg, 158.0, 168.0, 2.0), fill=WF_TC + (255,))

        # Sweeping terracotta second hand (slightly fuller for crisp 380px WebP chroma)
        if sec is not None:
            d.polygon(_rect_poly_ss(C, C, sec * 6.0, -24.0, 190.0, 0.95), fill=WF_TC + (255,))
            # 8-second light trail just outside the minute track, fading behind a bright head
            for i in range(47, -1, -1):
                k = (1.0 - i / 48.0) ** 2
                a0, a1 = math.radians(sec * 6.0 - i - 1.15), math.radians(sec * 6.0 - i)
                pts = [((C + r * math.sin(a)) * SS, (C - r * math.cos(a)) * SS)
                       for r, a in ((190, a0), (192, a0), (192, a1), (190, a1))]
                d.polygon(pts, fill=tuple(int(ch * k) for ch in WF_TC) + (255,))

        # Center pinion cap (SDF for razor-sharp circle)
        out = np.array(im)
        if sec is not None:
            sa = math.radians(sec * 6.0)
            draw_disc_sdf(out, C + 191 * math.sin(sa), C - 191 * math.cos(sa), 2.5, (0xF2, 0xC4, 0xB4))
        draw_disc_sdf(out, C, C, 7.5, WF_RH)
        draw_disc_sdf(out, C, C, 5.0, (0, 0, 0))
        draw_disc_sdf(out, C, C, 3.0, WF_TC if sec is not None else WF_RH)
        return Image.fromarray(out, mode="RGBA")

    def render_aod(self, claude_left: float, gemini_left: float, h: int, m: int) -> Image.Image:
        """Render authentic Always-On Display (drawAod in T3FaceView.mc) at 2x SS."""
        buf = np.zeros((OLED_SS, OLED_SS, 4), dtype=np.uint8)
        buf[:, :, 3] = 255

        # Thin dim quota arcs (SDF)
        if claude_left > 0.0:
            draw_arc_270_sdf(buf, 106, C, 55.0, 2.3, 0.0, claude_left, wf_aod_arc_color(claude_left))
        if gemini_left > 0.0:
            draw_arc_270_sdf(buf, 284, C, 55.0, 2.3, 0.0, gemini_left, wf_aod_arc_color(gemini_left))

        im = Image.fromarray(buf, mode="RGBA")
        d = ImageDraw.Draw(im)

        # 12 dim hour ticks (double at 12)
        tick_c = (0x68, 0x68, 0x64, 255)
        for hh in range(12):
            if hh == 0:
                d.polygon(_rect_poly_ss(C, C, -2.2, 174.0, 182.0, 0.95), fill=tick_c)
                d.polygon(_rect_poly_ss(C, C, 2.2, 174.0, 182.0, 0.95), fill=tick_c)
            else:
                d.polygon(_rect_poly_ss(C, C, hh * 30.0, 174.0, 182.0, 0.95), fill=tick_c)

        # Subdial numbers
        for sx, val in ((106, claude_left), (284, gemini_left)):
            txt = str(int(round(max(0.0, min(100.0, val)))))
            d.text((sx * SS, (C + 43) * SS), txt, font=self.assets.wf_aod, fill=(0x8E, 0x8E, 0x8A, 255), anchor="ms")

        # Date
        _draw_tracked_center(d, C, 66.0, self.assets.wf_date, [(f"{self.dow} {self.day}", (0x82, 0x86, 0x8C))], 2.0)

        # Terracotta dot + HR
        hv = str(self.hr)
        hx = C + 4
        hw_1x = self.assets.wf_aod_hr.getlength(hv) / SS
        dot_x = (hx - hw_1x / 2.0 - 10.0) * SS
        dot_y = 89.0 * SS
        dr = 2.0 * SS
        d.ellipse((dot_x - dr, dot_y - dr, dot_x + dr, dot_y + dr), fill=(0x7A, 0x42, 0x32, 255))
        d.text((hx * SS, 96.0 * SS), hv, font=self.assets.wf_aod_hr, fill=(0x7A, 0x7A, 0x76, 255), anchor="ms")

        # Battery number
        d.text((C * SS, 311.0 * SS), str(self.batt), font=self.assets.wf_aod, fill=(0x7A, 0x7A, 0x76, 255), anchor="ms")

        # Hollow outline hands (1.8px outline #A4A49E, black interior to mask arcs behind)
        h_deg = ((h % 12) + m / 60.0) * 30.0
        m_deg = m * 6.0
        for deg, length, hw in ((h_deg, 95.0, 3.25), (m_deg, 168.0, 2.0)):
            d.polygon(_rect_poly_ss(C, C, deg, 13.1, length + 0.9, hw + 0.9), fill=(0xA4, 0xA4, 0x9E, 255))
            d.polygon(_rect_poly_ss(C, C, deg, 14.9, length - 0.9, hw - 0.9), fill=(0, 0, 0, 255))

        # Hollow center hub
        out = np.array(im)
        draw_disc_sdf(out, C, C, 6.9, (0xA4, 0xA4, 0x9E))
        draw_disc_sdf(out, C, C, 5.1, (0, 0, 0))
        return Image.fromarray(out, mode="RGBA")


def draw_touch_hold_ring(screen: Image.Image, u: float) -> Image.Image:
    """Subtle radial press & hold ring expanding at center of watch face before launching app."""
    u = max(0.0, min(1.0, u))
    out = screen.copy()
    buf = np.array(out)

    # Expanding outer ripple ring (compact around center pinion, never crowding subdial digits)
    r_ripple = lerp(14.0, 52.0, ease_out_cubic(u))
    ripple_a = math.sin(math.pi * u) * 0.62
    ripple_col = lerp_rgb(WF_RH, WF_TC, min(1.0, u * 1.25))
    draw_circle_sdf(buf, C, C, r_ripple, 1.8, ripple_col, alpha=ripple_a)

    # Subtle center touch glow
    glow_a = math.sin(math.pi * u) * 0.14
    draw_disc_sdf(buf, C, C, lerp(12.0, 30.0, ease_out_cubic(u)), WF_RH, alpha=glow_a)

    # Inner hold-completion ring (360-deg sweep as user holds)
    hold_u = min(1.0, u / 0.85)
    hold_fade = 1.0 if u < 0.82 else max(0.0, 1.0 - (u - 0.82) / 0.18)
    if hold_u > 0.01 and hold_fade > 0.01:
        # Use SDF circular progress arc starting from 12 o'clock
        cxs, cys, rs, ws = C * SS, C * SS, 24.0 * SS, 2.6 * SS
        pad = int(math.ceil(rs + ws + 4))
        x0, x1 = int(cxs) - pad, int(cxs) + pad + 1
        y0, y1 = int(cys) - pad, int(cys) + pad + 1
        yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        dx, dy = xx - cxs, yy - cys
        dist = np.hypot(dx, dy)
        d_rad = np.abs(dist - rs) - ws / 2.0
        sweep_deg = 360.0 * ease_out_cubic(hold_u)
        ang = (np.degrees(np.arctan2(dx, -dy)) + 360.0) % 360.0
        d_ang = np.where(ang <= sweep_deg, -10.0, np.minimum(ang - sweep_deg, 360.0 - ang) * (math.pi / 180.0) * dist)
        cov = np.clip(0.5 - np.maximum(d_rad, d_ang) / 1.2, 0.0, 1.0) * (0.85 * hold_fade)
        roi = buf[y0:y1, x0:x1, :3].astype(np.float32)
        col = np.array(WF_TC, dtype=np.float32)
        roi = roi * (1.0 - cov[..., None]) + col * cov[..., None]
        buf[y0:y1, x0:x1, :3] = np.clip(np.rint(roi), 0, 255).astype(np.uint8)

    return Image.fromarray(buf, mode="RGBA")


def scale_screen(im: Image.Image, scale: float) -> Image.Image:
    """Scale an OLED_SS square around its center on black background."""
    if abs(scale - 1.0) < 1e-4:
        return im
    nw = max(2, int(round(OLED_SS * scale)))
    nh = max(2, int(round(OLED_SS * scale)))
    scaled = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    ox = (OLED_SS - nw) // 2
    oy = (OLED_SS - nh) // 2
    if scale >= 1.0:
        crop = scaled.crop((-ox, -oy, -ox + OLED_SS, -oy + OLED_SS))
        canvas.paste(crop, (0, 0))
    else:
        canvas.paste(scaled, (ox, oy))
    return canvas


_BLACK_OLED = None


def dip_to_black(img_a: Image.Image, img_b: Image.Image, progress: float,
                 scale_a_end: float = 1.0, scale_b_start: float = 1.0) -> Image.Image:
    """Clean OLED fade-through-black transition: zero ghosting or double-vision text overlap."""
    global _BLACK_OLED
    if _BLACK_OLED is None:
        _BLACK_OLED = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    p = max(0.0, min(1.0, progress))
    if p < 0.46:
        u = ease_in_out_cubic(p / 0.46)
        src = scale_screen(img_a, lerp(1.0, scale_a_end, u))
        return Image.blend(src, _BLACK_OLED, u)
    if p < 0.54:
        return _BLACK_OLED
    u = ease_in_out_cubic((p - 0.54) / 0.46)
    dst = scale_screen(img_b, lerp(scale_b_start, 1.0, u))
    return Image.blend(_BLACK_OLED, dst, u)


def zoom_crossfade(img_a: Image.Image, img_b: Image.Image, progress: float,
                   scale_a_end: float = 0.93, scale_b_start: float = 0.94) -> Image.Image:
    return dip_to_black(img_a, img_b, progress, scale_a_end=scale_a_end, scale_b_start=scale_b_start)


# ---------------------------------------------------------------------------
# Watch App & Notification renderers (v0.4.0/v0.5.0 countdown style)
# ---------------------------------------------------------------------------

def draw_reset_icon_ss(d: ImageDraw.ImageDraw, cx: int, cy: int, color: tuple[int, int, int]):
    cx_s, cy_s = cx * SS, cy * SS
    r = 7 * SS
    steps = 32
    pts = []
    for i in range(steps + 1):
        ang = math.radians(-60 + 300 * (i / steps))
        pts.append((cx_s + r * math.cos(ang), cy_s + r * math.sin(ang)))
    d.line(pts, fill=color + (255,), width=int(round(1.8 * SS)), joint="curve")
    d.polygon([
        ((cx + 1) * SS, (cy - 10) * SS),
        ((cx + 7) * SS, (cy - 7) * SS),
        ((cx + 1) * SS, (cy - 3) * SS),
    ], fill=color + (255,))


def draw_clock_icon_ss(d: ImageDraw.ImageDraw, cx: int, cy: int, color: tuple[int, int, int]):
    cx_s, cy_s = cx * SS, cy * SS
    r = 6 * SS
    w = int(round(1.8 * SS))
    d.ellipse((cx_s - r, cy_s - r, cx_s + r, cy_s + r), outline=color + (255,), width=w)
    d.line((cx_s, cy_s, cx_s, cy_s - 4 * SS), fill=color + (255,), width=w)
    d.line((cx_s, cy_s, cx_s + 3 * SS, cy_s), fill=color + (255,), width=w)


def text_width(d: ImageDraw.ImageDraw, txt: str, font: ImageFont.FreeTypeFont) -> float:
    b = d.textbbox((0, 0), txt, font=font)
    return float(b[2] - b[0])


def draw_labelled_row(d: ImageDraw.ImageDraw, cx: int, cy: int, label: str, lf: ImageFont.FreeTypeFont,
                      val: str, vf: ImageFont.FreeTypeFont, val_color: tuple[int, int, int], suffix: str = ""):
    gap = 5 * SS
    wl = text_width(d, label, lf)
    wv = text_width(d, val, vf)
    ws = gap + text_width(d, suffix, lf) if suffix else 0
    x0 = cx * SS - (wl + gap + wv + ws) / 2.0
    asc_v, _ = vf.getmetrics()
    base_y = cy * SS + asc_v * 0.42
    d.text((x0, base_y), label, font=lf, fill=C_TEXT2 + (255,), anchor="ls")
    d.text((x0 + wl + gap, base_y), val, font=vf, fill=val_color + (255,), anchor="ls")
    if suffix:
        d.text((x0 + wl + gap + wv + gap, base_y), suffix, font=lf, fill=C_TEXT2 + (255,), anchor="ls")


def fmt_dur(sec: float) -> str:
    sec_i = max(60, int(round(sec)))
    if sec_i < 3600:
        return f"{sec_i // 60}m"
    h = sec_i // 3600
    m = (sec_i % 3600) // 60
    return f"{h}h{m}m" if (m > 0 and h < 10) else f"{h}h"


def render_page1(assets: Assets, c5: float, c7: float, c_sec: float, g5: float, g7: float, g_sec: float) -> Image.Image:
    buf = np.zeros((OLED_SS, OLED_SS, 4), dtype=np.uint8)
    buf[:, :, 3] = 255

    draw_ring_sdf(buf, 105, 150, 72, 16, c5, smooth_level_color(c5))
    draw_ring_sdf(buf, 105, 150, 50, 13, c7, smooth_level_color(c7))
    draw_ring_sdf(buf, 285, 150, 72, 16, g5, smooth_level_color(g5))
    draw_ring_sdf(buf, 285, 150, 50, 13, g7, smooth_level_color(g7))

    im = Image.fromarray(buf, mode="RGBA")
    d = ImageDraw.Draw(im)

    def col_text(x: int, p5: float, p7: float, sec5: float, d7: int, logo: Image.Image):
        im.alpha_composite(logo, (x * SS - logo.width // 2, 150 * SS - logo.height // 2))
        draw_labelled_row(d, x, 258, "5h", assets.f_lbl, f"{left_of(p5)}%", assets.f_big, session_color(p5), "left")

        rs = fmt_dur(sec5)
        tw = text_width(d, rs, assets.f_num)
        left = x * SS - (16 * SS + 5 * SS + tw) / 2.0
        rc = reset_color(p5)
        draw_reset_icon_ss(d, int(round(left / SS)) + 7, 291, rc)
        d.text((left + 21 * SS, 291 * SS), rs, font=assets.f_num, fill=rc + (255,), anchor="lm")

        wt = f"{left_of(p7)}%"
        if p7 >= 70.0:
            wt += f" · {d7}d"
        draw_labelled_row(d, x, 319, "7d", assets.f_lbl, wt, assets.f_num, week_color(p7))

    col_text(105, c5, c7, c_sec, 2, assets.logo_claude_big)
    col_text(285, g5, g7, g_sec, 3, assets.logo_gemini_big)
    return im


def draw_detail_block(d: ImageDraw.ImageDraw, assets: Assets, y: int, label: str, p: float, reset_line: str):
    x1, x2 = 70 * SS, 320 * SS
    ys = y * SS
    d.text((x1, ys), label, font=assets.f_num, fill=C_TEXT2 + (255,), anchor="lm")
    asc_v, _ = assets.f_val.getmetrics()
    base = ys + asc_v * 0.42
    d.text((x2, base), "left", font=assets.f_lbl, fill=C_TEXT2 + (255,), anchor="rs")
    vx = x2 - text_width(d, "left", assets.f_lbl) - 5 * SS
    d.text((vx, base), f"{left_of(p)}%", font=assets.f_val, fill=session_color(p) + (255,), anchor="rs")

    by = (y + 27) * SS
    bh = 10 * SS
    d.rounded_rectangle((x1, by - bh // 2, x2, by + bh // 2), radius=5 * SS, fill=track_color(p) + (255,))
    if left_of(p) > 0:
        fw = max(bh, int(round((x2 - x1) * left_of(p) / 100.0)))
        d.rounded_rectangle((x1, by - bh // 2, x1 + fw, by + bh // 2), radius=5 * SS, fill=smooth_level_color(p) + (255,))

    d.text((195 * SS, (y + 54) * SS), reset_line, font=assets.f_lbl, fill=reset_color(p) + (255,), anchor="mm")


def draw_checked_now(d: ImageDraw.ImageDraw, assets: Assets):
    t = "Checked now"
    tw = text_width(d, t, assets.f_foot)
    left = 195 * SS - (14 * SS + 6 * SS + tw) / 2.0
    draw_clock_icon_ss(d, int(round(left / SS)) + 7, 349, C_LABEL)
    d.text((left + 20 * SS, 349 * SS), t, font=assets.f_foot, fill=C_LABEL + (255,), anchor="lm")


def render_page_claude(assets: Assets) -> Image.Image:
    im = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    d = ImageDraw.Draw(im)
    name = "Claude"
    tw = text_width(d, name, assets.f_title)
    lw = assets.logo_claude_sm.width
    left = 195 * SS - (lw + 8 * SS + tw) / 2.0
    im.alpha_composite(assets.logo_claude_sm, (int(round(left)), 46 * SS - assets.logo_claude_sm.height // 2))
    d.text((left + lw + 8 * SS, 46 * SS), name, font=assets.f_title, fill=C_TEXT + (255,), anchor="lm")

    draw_detail_block(d, assets, 92, "5-hour", 93, "Resets 18:41 · in 1h19m")
    draw_detail_block(d, assets, 184, "Weekly", 78, "Resets Fri 22:21 · in 2d4h")
    d.text((195 * SS, 276 * SS), "1 reset credit", font=assets.f_num, fill=C_TEXT + (255,), anchor="mm")
    d.text((195 * SS, 303 * SS), "refills 5h & 7d · until Dec 21", font=assets.f_lbl, fill=C_TEXT2 + (255,), anchor="mm")
    draw_checked_now(d, assets)
    return im


def render_page_gemini(assets: Assets) -> Image.Image:
    im = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    d = ImageDraw.Draw(im)
    name = "Gemini"
    tw = text_width(d, name, assets.f_title)
    lw = assets.logo_gemini_sm.width
    left = 195 * SS - (lw + 8 * SS + tw) / 2.0
    im.alpha_composite(assets.logo_gemini_sm, (int(round(left)), 46 * SS - assets.logo_gemini_sm.height // 2))
    d.text((left + lw + 8 * SS, 46 * SS), name, font=assets.f_title, fill=C_TEXT + (255,), anchor="lm")

    draw_detail_block(d, assets, 92, "5-hour", 35, "Resets 20:21 · in 2h59m")
    draw_detail_block(d, assets, 184, "Weekly", 72, "Resets Sun 17:21 · in 3d23h")
    d.text((195 * SS, 276 * SS), "Claude & GPT in Antigravity", font=assets.f_lbl, fill=C_TEXT2 + (255,), anchor="mm")
    d.text((195 * SS, 303 * SS), "5h 60%  ·  7d 88%", font=assets.f_num, fill=C_TEXT + (255,), anchor="mm")
    draw_checked_now(d, assets)
    return im


def render_notif_screen(assets: Assets) -> Image.Image:
    im = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    d = ImageDraw.Draw(im)
    im.alpha_composite(assets.notif_icon, ((195 - 42) * SS, (138 - 42) * SS))
    d.text((195 * SS, 214 * SS), "Claude 5h · 7% left", font=assets.f_notif_title, fill=C_TEXT + (255,), anchor="mm")
    d.text((195 * SS, 258 * SS), "Resets 18:41", font=assets.f_notif_title, fill=C_TEXT + (255,), anchor="mm")
    return im


def draw_page_dots(screen: Image.Image, active_idx: int, opacity: float = 1.0):
    if opacity <= 0.01:
        return
    overlay = Image.new("RGBA", screen.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    x0 = (195 - 2 * 7) * SS
    a = int(round(255 * max(0.0, min(1.0, opacity))))
    for i in range(3):
        c = C_TEXT if i == active_idx else C_DIV
        cx = x0 + i * 14 * SS
        cy = 375 * SS
        r = 3 * SS
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=c + (a,))
    screen.alpha_composite(overlay)


def slide_vertical(top_img: Image.Image, bot_img: Image.Image, progress: float) -> Image.Image:
    dy = int(round(OLED_SS * ease_out_cubic(progress)))
    out = Image.new("RGBA", (OLED_SS, OLED_SS), (0, 0, 0, 255))
    out.paste(top_img, (0, -dy))
    out.paste(bot_img, (0, OLED_SS - dy))
    return out


def composite_watch(screen: Image.Image, bezel: Image.Image, aperture: tuple[int, int, int, int],
                    oled_mask_1x: Image.Image, out_size: tuple[int, int]) -> Image.Image:
    ax0, ay0, ax1, ay1 = aperture
    scr_1x = screen.resize((ax1 - ax0, ay1 - ay0), Image.Resampling.LANCZOS)
    comp = Image.new("RGBA", bezel.size, (0, 0, 0, 0))
    # Paint solid black slightly oversized (+2px) behind the bezel inner aperture rim so zero light hairline appears
    ImageDraw.Draw(comp).ellipse((ax0 - 2, ay0 - 2, ax1 + 1, ay1 + 1), fill=(0, 0, 0, 255))
    comp.paste(scr_1x, (ax0, ay0), oled_mask_1x)
    comp = Image.alpha_composite(comp, bezel)
    return comp.resize(out_size, Image.Resampling.LANCZOS)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--font-scale", type=float, default=0.88)
    parser.add_argument("--quality", type=int, default=86, help="libwebp_anim -q:v quality (0..100)")
    parser.add_argument("--keys", action="store_true", help="compare key screens with simulator screenshots")
    parser.add_argument("--out", type=Path, default=REPO / "docs" / "media" / "hero.webp")
    args = parser.parse_args()

    bezel, aperture = clean_bezel()
    out_w = OUT_W
    out_h = (int(round(out_w * bezel.height / bezel.width)) // 2) * 2
    out_size = (out_w, out_h)
    ax0, ay0, ax1, ay1 = aperture
    assets = Assets(font_scale=args.font_scale)
    oled_mask_1x = assets.oled_mask_ss.resize((ax1 - ax0, ay1 - ay0), Image.Resampling.LANCZOS)

    wf = WatchFaceRenderer(assets, dow="THU", day="17", hr=78, batt=84)

    # App screens (matching drained state: Claude 5h 7% left / 7d 22%, Gemini 5h 65% left / 7d 28%)
    K_C5, K_C7, K_CS = 93.0, 78.0, 1 * 3600 + 19 * 60
    K_G5, K_G7, K_GS = 35.0, 72.0, 2 * 3600 + 59 * 60

    crit_p1_raw = render_page1(assets, K_C5, K_C7, K_CS, K_G5, K_G7, K_GS)
    crit_p1 = crit_p1_raw.copy()
    draw_page_dots(crit_p1, 0)
    page2_raw = render_page_claude(assets)
    page2 = page2_raw.copy()
    draw_page_dots(page2, 1)
    page3_raw = render_page_gemini(assets)
    page3 = page3_raw.copy()
    draw_page_dots(page3, 2)
    notif = render_notif_screen(assets)

    if args.keys:
        keys = [
            ("face-active", None, wf.render_active(58.0, 88.0, 10, 9, 36.0, 0.78, 0.0)),
            ("face-aod", None, wf.render_aod(7.0, 65.0, 10, 9)),
            ("app-kritis.png", REPO / "docs" / "screenshots" / "app-kritis.png", crit_p1),
            ("app-claude.png", REPO / "docs" / "screenshots" / "app-claude.png", page2),
            ("app-gemini.png", REPO / "docs" / "screenshots" / "app-gemini.png", page3),
            ("notifikasi.png", REPO / "docs" / "screenshots" / "notifikasi.png", notif),
        ]
        cw, ch = out_w, out_h
        cmp = Image.new("RGBA", (len(keys) * (cw + 16) - 16, 2 * ch + 60), (13, 17, 23, 255))
        d = ImageDraw.Draw(cmp)
        lf = ImageFont.truetype(str(FONT_DIR / "Roboto-Regular.ttf"), 20)
        for i, (name, real_path, scr) in enumerate(keys):
            x = i * (cw + 16)
            if real_path is not None and real_path.exists():
                real = Image.open(real_path).convert("RGBA").resize(out_size, Image.Resampling.LANCZOS)
                cmp.alpha_composite(real, (x, 30))
                d.text((x + 10, 4), "simulator: " + name, fill=(230, 237, 243, 255), font=lf)
            else:
                d.text((x + 10, 4), "synthetic: " + name, fill=(230, 237, 243, 255), font=lf)
            fin = composite_watch(scr, bezel, aperture, oled_mask_1x, out_size)
            cmp.alpha_composite(fin, (x, ch + 60))
            d.text((x + 10, ch + 34), "hero render: " + name, fill=(230, 237, 243, 255), font=lf)
        outp = SCRATCH / "hero-keys-vs-simulator.png"
        cmp.convert("RGB").save(outp)
        print("Saved", outp, out_size)
        return

    bezel_down_tick = bezel.copy()
    td = ImageDraw.Draw(bezel_down_tick)
    td.rounded_rectangle((max(0, ax0 - 56), ay0 + 296, max(4, ax0 - 40), ay0 + 358), radius=6, fill=(255, 255, 255, 42))

    # Pre-render static AOD screen at drained state (7% / 65%)
    aod_drained = wf.render_aod(7.0, 65.0, 10, 9)

    out_webp = args.out
    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo",
        "-pix_fmt", "rgba",
        "-s", f"{out_w}x{out_h}",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libwebp_anim",
        "-pix_fmt", "yuva420p",
        "-lossless", "0",
        "-q:v", str(args.quality),
        "-compression_level", "6",
        "-loop", "0",
        str(out_webp),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    # Watch face clock base: 10:09, second hand starts at 36.0s
    # EKG sweep period 1.60s divides 9.60s evenly (6 exact cycles -> seamless C1 loop!)
    WF_H, WF_M = 10, 9
    S0 = 36.0
    ECG_PERIOD = 1.60

    try:
        for f in range(TOTAL_FRAMES):
            t = f / FPS
            use_bezel = bezel
            ecg_phase = (t % ECG_PERIOD) / ECG_PERIOD

            if t < 1.40:
                # 1. Watch Face "Caliber" Active (Healthy: 58 / 88)
                screen = wf.render_active(58.0, 88.0, WF_H, WF_M, S0 + t, ecg_phase, claude_week_dot=0.0)

            elif t < 3.10:
                # 2. Live Quota Drain on Watch Face (Claude 58 -> 7, Gemini 88 -> 65)
                u = ease_in_out_cubic((t - 1.40) / 1.70)
                c_left = lerp(58.0, 7.0, u)
                g_left = lerp(88.0, 65.0, u)
                # Pop in red weekly alert dot once Claude crosses critical (~u >= 0.72)
                wdot = max(0.0, min(1.0, (u - 0.72) / 0.16))
                screen = wf.render_active(c_left, g_left, WF_H, WF_M, S0 + t, ecg_phase, claude_week_dot=wdot)

            elif t < 4.15:
                # 3. Always-On Display (AOD) Glimpse: 0.20s OLED dip-to-black -> 0.60s hold -> 0.25s wake
                dt = t - 3.10
                if dt < 0.20:
                    active = wf.render_active(7.0, 65.0, WF_H, WF_M, S0 + t, ecg_phase, claude_week_dot=1.0)
                    screen = dip_to_black(active, aod_drained, dt / 0.20)
                elif dt < 0.80:
                    screen = aod_drained
                else:
                    active = wf.render_active(7.0, 65.0, WF_H, WF_M, S0 + t, ecg_phase, claude_week_dot=1.0)
                    screen = dip_to_black(aod_drained, active, (dt - 0.80) / 0.25)

            elif t < 4.80:
                # 4. Touch & Hold Launch to Watch App: 0.35s press ring + 0.30s scale/crossfade
                dt = t - 4.15
                active = wf.render_active(7.0, 65.0, WF_H, WF_M, S0 + t, ecg_phase, claude_week_dot=1.0)
                if dt < 0.35:
                    screen = draw_touch_hold_ring(active, dt / 0.35)
                else:
                    p = (dt - 0.35) / 0.30
                    screen = zoom_crossfade(active, crit_p1, p, scale_a_end=0.90, scale_b_start=0.92)

            elif t < 8.35:
                # 5. Watch App & Alert Notification
                # 4.80-5.40 P1 hold | 5.40-5.66 slide P2 | 5.66-6.42 P2 hold
                # 6.42-6.68 slide P3 | 6.68-7.40 P3 hold | 7.40-7.66 slide Notif | 7.66-8.35 Notif hold
                if t < 5.40:
                    screen = crit_p1
                elif t < 5.66:
                    dt = t - 5.40
                    if dt < 0.11:
                        use_bezel = bezel_down_tick
                    p = dt / 0.26
                    screen = slide_vertical(crit_p1_raw, page2_raw, p)
                    draw_page_dots(screen, 1 if p >= 0.5 else 0)
                elif t < 6.42:
                    screen = page2
                elif t < 6.68:
                    dt = t - 6.42
                    if dt < 0.11:
                        use_bezel = bezel_down_tick
                    p = dt / 0.26
                    screen = slide_vertical(page2_raw, page3_raw, p)
                    draw_page_dots(screen, 2 if p >= 0.5 else 1)
                elif t < 7.40:
                    screen = page3
                elif t < 7.66:
                    dt = t - 7.40
                    p = dt / 0.26
                    screen = slide_vertical(page3_raw, notif, p)
                    draw_page_dots(screen, 2, opacity=max(0.0, 1.0 - p * 2.0))
                else:
                    screen = notif

            else:
                # 6. 8.35 -> 9.60: Seamless Return to Watch Face + Subdial Refill -> exact t=0.00 state
                # Second hand aligns smoothly to S0 = 36.0 at t = 9.60 (moving forward at +1 sec/sec!)
                dt = t - 8.35
                sec_loop = S0 - (DURATION_S - t)
                if dt < 0.30:
                    p = dt / 0.30
                    wf_in = wf.render_active(7.0, 65.0, WF_H, WF_M, sec_loop, ecg_phase, claude_week_dot=1.0)
                    screen = zoom_crossfade(notif, wf_in, p, scale_a_end=0.92, scale_b_start=1.05)
                else:
                    u_refill = ease_in_out_cubic((dt - 0.30) / 0.95)
                    c_left = lerp(7.0, 58.0, u_refill)
                    g_left = lerp(65.0, 88.0, u_refill)
                    wdot = max(0.0, min(1.0, 1.0 - u_refill / 0.22))
                    screen = wf.render_active(c_left, g_left, WF_H, WF_M, sec_loop, ecg_phase, claude_week_dot=wdot)

            final = composite_watch(screen, use_bezel, aperture, oled_mask_1x, out_size)
            proc.stdin.write(final.tobytes())

        proc.stdin.close()
        _, err = proc.communicate(timeout=240)
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg failed:\n{err.decode(errors='replace')}")
    finally:
        if proc.poll() is None:
            proc.kill()

    sz_mb = out_webp.stat().st_size / (1024 * 1024)
    print(f"Rendered {TOTAL_FRAMES} frames @ {FPS} FPS ({DURATION_S:.2f}s) -> {out_webp} ({sz_mb:.2f} MB)")


if __name__ == "__main__":
    main()
