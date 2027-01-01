#!/usr/bin/env python3
"""
Capture the README screenshots (docs/screenshots/*.png) from the Connect IQ Simulator (Windows only).

Builds temporary variants of watch/ in %TEMP%/t3-gauge-ss/ (app view without the glance, a start page,
Settings opened, a notification fired on the first fetch), serves sample snapshots from
pusher/sample-snapshot.mjs through pusher/dev-server.mjs, grabs the simulator window with Win32
PrintWindow (works in the background), and cuts the watch out on a transparent 500x750 canvas.
simulator.ini is backed up, set to UseHttpsRequirements=0 for the local http server, and restored.

  python docs/tools/capture_sim.py                       # all README screenshots -> docs/screenshots
  SS_CALIBER=1 python docs/tools/capture_sim.py          # also capture T3 Gauge Caliber shots (caliber-*.png)
  SS_HALO=1 python docs/tools/capture_sim.py             # also capture T3 Gauge Halo shots (halo-*.png)
  SS_ONLY=app.png,glance.png python docs/tools/capture_sim.py
  SS_ONLY=caliber-normal.png,caliber-aod.png SS_CALIBER=1 python docs/tools/capture_sim.py
  SS_OUT=<folder> SS_EXTRA=1 python docs/tools/capture_sim.py   # also extra check shots (x-*.png)
  SS_RAW=1 ...                                            # watch faces: also <name>-raw.png, the 390x390 display at 1:1
                                                          # (lit pixels of always-on shots are printed)

Needs watch/.env with CIQ_DEV_KEY, Python with opencv-python, numpy and Pillow, and Node.
Uses only sample numbers, never real usage. Close the simulator first (it is restarted).
"""
import io
import ctypes
from ctypes import wintypes
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
TEMP_ROOT = Path(os.environ["TEMP"]) / "t3-gauge-ss"
APPDATA = Path(os.environ["APPDATA"])
SIM_INI = APPDATA / "Garmin" / "ConnectIQ" / "simulator.ini"
SIM_DATA_DIR = Path(os.environ["TEMP"]) / "com.garmin.connectiq" / "GARMIN" / "APPS" / "DATA"
# Sample snapshot served to the simulator; kept out of pusher/out/ so a real --dry-run snapshot is never touched.
SNAP_FILE = TEMP_ROOT / "snapshot.json"
SNAP_ENV = {**os.environ, "SNAPSHOT_FILE": str(SNAP_FILE)}
OUT_DIR = Path(os.environ.get("SS_OUT", str(REPO / "docs" / "screenshots")))

# Win32 constants & structs
user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
PW_RENDERFULLCONTENT = 2
WM_CLOSE = 0x0010
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
MK_LBUTTON = 0x0001
SW_RESTORE = 9
SW_MAXIMIZE = 3


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


def read_sdk() -> Path:
    cfg = APPDATA / "Garmin" / "ConnectIQ" / "current-sdk.cfg"
    return Path(cfg.read_text(encoding="utf-8").strip().rstrip("\\/"))


def read_dev_key() -> str:
    env_file = REPO / "watch" / ".env"
    for line in env_file.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\s*CIQ_DEV_KEY\s*=\s*(.*?)\s*$", line)
        if m:
            val = m.group(1).strip()
            if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
                val = val[1:-1]
            return val
    raise RuntimeError("CIQ_DEV_KEY not found in watch/.env")


def prepare_variant(name: str, *, remove_glance: bool = False, page: int = 0,
                    open_settings: bool = False, open_picker: bool = False, notif_mode: str | None = None) -> Path:
    vdir = TEMP_ROOT / "variants" / name
    if vdir.exists():
        shutil.rmtree(vdir)
    vdir.mkdir(parents=True)
    shutil.copy2(REPO / "watch" / "manifest.xml", vdir / "manifest.xml")

    src_dir = vdir / "source"
    shutil.copytree(REPO / "watch" / "source", src_dir)
    shutil.copytree(REPO / "watch" / "source-default", vdir / "source-default")
    shutil.copytree(REPO / "shared", vdir / "shared")

    res_dir = vdir / "resources"
    shutil.copytree(REPO / "watch" / "resources", res_dir)

    if notif_mode:
        dxml = res_dir / "drawables" / "drawables.xml"
        txt = dxml.read_text(encoding="utf-8")
        txt = txt.replace(' scope="background"', '')
        dxml.write_text(txt, encoding="utf-8")

    if remove_glance:
        app_mc = src_dir / "T3GaugeApp.mc"
        txt = app_mc.read_text(encoding="utf-8")
        txt = re.sub(
            r'\s*\(:typecheck\(disableBackgroundCheck\)\)\s*\n\s*function getGlanceView\(\).*?\n\s*\}',
            "",
            txt,
            flags=re.DOTALL,
        )
        app_mc.write_text(txt, encoding="utf-8")

    view_mc = src_dir / "T3GaugeView.mc"
    vtxt = view_mc.read_text(encoding="utf-8")
    if page != 0:
        # Without data there is only the summary page, so jump once the first snapshot is in.
        first = "        Publish.update();\n        reload();\n        WatchUi.requestUpdate();"
        assert vtxt.count(first) == 1
        vtxt = vtxt.replace(first, first.replace("reload();", f"reload();\n        _page = {page};"))
    if open_settings or open_picker:
        vtxt = vtxt.replace(
            "private var _page as Number = 0;",
            "private var _page as Number = 0;\n    private var _menuOnce as Boolean = false;",
        )
        action = "SlotPickerMenu.open(0, new WatchUi.Menu2({:title => \"Settings\"}));" if open_picker else "SettingsMenu.open();"
        vtxt = vtxt.replace(
            "    function onShow() as Void {\n        reload();\n",
            f"    function onShow() as Void {{\n        reload();\n        if (!_menuOnce) {{\n            _menuOnce = true;\n            {action}\n            return;\n        }}\n",
            1,
        )
    if notif_mode:
        vtxt = "import Toybox.Application;\nimport Toybox.Time;\n" + vtxt
        vtxt = vtxt.replace(
            "private var _page as Number = 0;",
            "private var _page as Number = 0;\n    private var _notifOnce as Boolean = false;",
        )
        if notif_mode == "crit":
            inject = (
                '        if (!_notifOnce && responseCode == 200 && data instanceof Dictionary) {\n'
                '            _notifOnce = true;\n'
                '            Application.Storage.deleteValue("al");\n'
                '            Alerts.check(data as Dictionary);\n'
                '        }'
            )
        elif notif_mode == "reset":
            inject = (
                '        if (!_notifOnce && responseCode == 200 && data instanceof Dictionary) {\n'
                '            _notifOnce = true;\n'
                '            Application.Storage.setValue("al", {"c" => (Time.now().value() - 10)} as Dictionary<Application.Storage.KeyType, Application.Storage.ValueType>);\n'
                '            Alerts.check(data as Dictionary);\n'
                '        }'
            )
        else:
            inject = ""
        assert "        Fetch.persist(responseCode, data, start);" in vtxt
        vtxt = vtxt.replace(
            "        Fetch.persist(responseCode, data, start);",
            "        Fetch.persist(responseCode, data, start);\n" + inject,
        )
    view_mc.write_text(vtxt, encoding="utf-8")

    jungle = vdir / "monkey.jungle"
    jungle.write_text(
        "project.manifest = manifest.xml\n"
        "base.sourcePath = source;source-default;shared\n"
        "base.resourcePath = resources\n",
        encoding="utf-8",
    )
    return vdir


# Watch faces: screenshot prefix -> (build.mjs flag, project folder, PRG name, view file, sample clock for AOD).
FACES = {
    "caliber": ("--caliber", "caliber", "T3GaugeCaliber", "T3FaceView.mc", 1009),
    "halo": ("--halo", "halo", "T3GaugeHalo", "HairView.mc", 2348),
}
FACE_ENV_ALIASES = {"caliber": ("SS_CALIBER", "SS_FACE"), "halo": ("SS_HALO", "SS_HAIRLINE")}
FACE_STATES = ["normal", "low", "weekly", "stale", "gstale", "est", "empty", "codex", "same", "samew"]
FACE_EXTRA_STATES = ["other", "blocked", "blockedmix"]


def build_face_sample(state: str, out_prg: Path, kind: str = "caliber", clock: str | None = None) -> None:
    """Build <prg>-sample.prg via watch/build.mjs --caliber|--halo --sample <state> and copy to out_prg."""
    flag, _, prg, _, _ = FACES[kind]
    out_prg.parent.mkdir(parents=True, exist_ok=True)
    res = subprocess.run(
        ["node", str(REPO / "watch" / "build.mjs"), flag, "--sample", state, *(["--clock", clock] if clock else [])],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        print(f"FACE BUILD FAILED for {kind} {state}:\n{res.stdout}\n{res.stderr}")
        raise RuntimeError(f"build.mjs {flag} --sample {state} failed")
    shutil.copy2(REPO / "watch" / "bin" / f"{prg}-sample.prg", out_prg)


def build_face_aod_variant(sdk: Path, dev_key: str, out_prg: Path, kind: str = "caliber") -> None:
    """Build a temporary watch face variant forced into Always-On (sleep) mode with normal sample data."""
    _, _, _, view_file, clock = FACES[kind]
    vdir = face_tree(".", kind, TEMP_ROOT / "variants" / f"{kind}_aod")

    now = int(time.time())
    payload = f"2|{now}|{now}|42|{now + 134 * 60}|63|{now + 4620 * 60}|{now}|12|{now + 270 * 60}|5|{now + 8640 * 60}"
    sdir = vdir / "source-sample"
    (sdir / "Sample.mc").write_text(
        "import Toybox.Lang;\n\nmodule Sample {\n"
        f'    const PAYLOAD = "{payload}";\n'
        "    const HR = 62;\n"
        "    const BATT = 78;\n"
        f"    const CLOCK = {clock};\n"
        "    const SEC = -1;\n"
        "    const FORCE = true;\n"
        "}\n",
        encoding="utf-8",
    )

    view_mc = vdir / "source" / view_file
    vtxt = view_mc.read_text(encoding="utf-8")
    assert "    var _awake as Boolean = true;" in vtxt
    vtxt = vtxt.replace("    var _awake as Boolean = true;", "    var _awake as Boolean = false;", 1)
    view_mc.write_text(vtxt, encoding="utf-8")

    build_variant(sdk, dev_key, vdir, out_prg)


def face_tree(rev: str, kind: str, vdir: Path) -> Path:
    """Copy one face (sources, shared code, resources) from a commit, or from the working tree when rev is ".", into vdir, with
    its own jungle reading sample data from <face>/source-sample. Returns the face folder."""
    folder = FACES[kind][1]
    shutil.rmtree(vdir, ignore_errors=True)
    vdir.mkdir(parents=True)
    parts = [folder, "face-shared", "shared"]
    if rev == ".":
        for p in parts:
            shutil.copytree(REPO / p, vdir / p, ignore=shutil.ignore_patterns("source-sample", "sample.jungle"))
    else:
        tar = subprocess.run(["git", "archive", rev, *parts], cwd=REPO, capture_output=True, check=True).stdout
        tarfile.open(fileobj=io.BytesIO(tar)).extractall(vdir, filter="data")
    face = vdir / folder
    jungle = face / "monkey.jungle"
    txt = jungle.read_text(encoding="utf-8")
    assert "source-default" in txt
    jungle.write_text(txt.replace("source-default", "source-sample"), encoding="utf-8")
    look = face / "source" / "Look.mc"
    for name in filter(None, os.environ.get("LOOK", "").upper().split("+") if look.exists() else []):  # design variants, see Look.mc
        look.write_text(look.read_text(encoding="utf-8").replace(f"{name} = false", f"{name} = true"), encoding="utf-8")
    (face / "source-sample").mkdir()
    return face


def build_variant(sdk: Path, dev_key: str, vdir: Path, out_prg: Path) -> None:
    out_prg.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "cmd.exe", "/d", "/c",
        str(sdk / "bin" / "monkeyc.bat"),
        "-d", "fr165",
        "-f", str(vdir / "monkey.jungle"),
        "-o", str(out_prg),
        "-y", dev_key,
        "-w", "-l", "2",
        *os.environ.get("CIQ_FLAGS", "").split(),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        print(f"BUILD FAILED for {vdir.name}:\n{res.stdout}\n{res.stderr}")
        raise RuntimeError(f"monkeyc failed for {vdir.name}")
    if res.stderr.strip():
        print(f"[{vdir.name}] stderr:", res.stderr.strip())


def find_simulator_hwnd() -> int:
    found = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, lparam):
        if user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            if n > 0:
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if buf.value == "CIQ Simulator" or ("Connect IQ" in buf.value and "Simulator" in buf.value):
                    found.append((hwnd, buf.value))
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    if not found:
        return 0
    return found[0][0]


def find_canvas_child(hwnd: int) -> tuple[int, tuple[int, int, int, int]]:
    """Find the largest child window inside the simulator (the watch canvas area)."""
    children = []
    EnumChildProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    prect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(prect))

    def cb(ch, lparam):
        if user32.IsWindowVisible(ch):
            r = wintypes.RECT()
            user32.GetWindowRect(ch, ctypes.byref(r))
            w = r.right - r.left
            h = r.bottom - r.top
            if w > 200 and h > 300:
                children.append((w * h, ch, (r.left - prect.left, r.top - prect.top, r.right - prect.left, r.bottom - prect.top)))
        return True

    user32.EnumChildWindows(hwnd, EnumChildProc(cb), 0)
    if not children:
        w = prect.right - prect.left
        h = prect.bottom - prect.top
        # Exclude window title + menu bar at top (~64px) and status bar at bottom (~28px)
        return hwnd, (8, 64, max(20, w - 8), max(80, h - 28))
    children.sort(reverse=True)
    return children[0][1], children[0][2]


def print_window_image(hwnd: int) -> Image.Image:
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    w = rect.right - rect.left
    h = rect.bottom - rect.top

    hwnd_dc = user32.GetWindowDC(hwnd)
    mem_dc = gdi32.CreateCompatibleDC(hwnd_dc)
    bmp = gdi32.CreateCompatibleBitmap(hwnd_dc, w, h)
    old = gdi32.SelectObject(mem_dc, bmp)
    ok = user32.PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT)
    if not ok:
        user32.PrintWindow(hwnd, mem_dc, 0)

    bmi = BITMAPINFOHEADER()
    bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bmi.biWidth = w
    bmi.biHeight = -h
    bmi.biPlanes = 1
    bmi.biBitCount = 32
    bmi.biCompression = 0

    buf = ctypes.create_string_buffer(w * h * 4)
    gdi32.GetDIBits(mem_dc, bmp, 0, h, buf, ctypes.byref(bmi), 0)

    gdi32.SelectObject(mem_dc, old)
    gdi32.DeleteObject(bmp)
    gdi32.DeleteDC(mem_dc)
    user32.ReleaseDC(hwnd, hwnd_dc)

    arr = np.frombuffer(buf, dtype=np.uint8).reshape((h, w, 4))
    # BGRA -> RGBA
    rgba = arr[:, :, [2, 1, 0, 3]].copy()
    rgba[:, :, 3] = 255
    return Image.fromarray(rgba, mode="RGBA")


def extract_watch_rgba(raw_win: Image.Image, crop_box: tuple[int, int, int, int]) -> Image.Image:
    """
    Crop to the simulator canvas, flood-fill exterior white background to transparent,
    decontaminate 1-2px anti-aliased edge pixels against white, and center-fit to 500x750.
    """
    x0, y0, x1, y1 = crop_box
    canvas = raw_win.crop((x0, y0, x1, y1)).convert("RGBA")
    arr = np.array(canvas)
    h, w = arr.shape[:2]

    # Trim potential 4px gray borders around canvas if any
    # Find largest white connected region starting from corners (inset by 12px)
    rgb = arr[:, :, :3].astype(np.int16)
    is_near_white = (rgb[:, :, 0] >= 242) & (rgb[:, :, 1] >= 242) & (rgb[:, :, 2] >= 242)
    mask = np.zeros((h + 2, w + 2), np.uint8)
    # Build floodfill map on binary non-white
    bin_bg = is_near_white.astype(np.uint8) * 255

    # Ensure border ring of 1px is white so floodfill from (0,0) reaches all sides
    padded = np.pad(bin_bg, 1, mode="constant", constant_values=255)
    ff_mask = np.zeros((h + 4, w + 4), np.uint8)
    cv2.floodFill(padded, ff_mask, (0, 0), 128, flags=4)
    exterior = (padded[1:-1, 1:-1] == 128)

    # Also mask out any simulator scrollbars/status bar edges if exterior didn't cross a 1px gray frame
    # Find bounding box of non-exterior watch pixels inside central region (ignore 6px edge frame)
    inner_non_ext = ~exterior
    inner_non_ext[:6, :] = False
    inner_non_ext[-6:, :] = False
    inner_non_ext[:, :6] = False
    inner_non_ext[:, -6:] = False
    ys, xs = np.where(inner_non_ext)
    if len(xs) == 0 or len(ys) == 0:
        raise RuntimeError("Could not detect watch silhouette in simulator capture!")

    # Recompute floodfill starting strictly inside the canvas white margin around watch
    bx0, bx1 = max(0, int(xs.min()) - 8), min(w, int(xs.max()) + 8)
    by0, by1 = max(0, int(ys.min()) - 8), min(h, int(ys.max()) + 8)
    sub = arr[by0:by1, bx0:bx1].copy()
    sh, sw = sub.shape[:2]
    sub_rgb = sub[:, :, :3].astype(np.float32)

    # Strict exterior floodfill from top-left of sub-crop (which is pure white margin)
    white_mask = ((sub_rgb[:, :, 0] >= 244) & (sub_rgb[:, :, 1] >= 244) & (sub_rgb[:, :, 2] >= 244)).astype(np.uint8) * 255
    ff2 = np.zeros((sh + 2, sw + 2), np.uint8)
    for seed in [(0, 0), (sw - 1, 0), (0, sh - 1), (sw - 1, sh - 1)]:
        if white_mask[seed[1], seed[0]] == 255:
            cv2.floodFill(white_mask, ff2, seed, 128, flags=4)
    ext = (white_mask == 128)

    alpha = np.where(ext, 0.0, 255.0).astype(np.float32)

    # Color decontamination on 1-2px border around exterior white:
    # A pixel blended over white (255,255,255) has C_obs = alpha*C_fg + (1-alpha)*255.
    # For bright gray edge pixels adjacent to exterior, compute soft alpha from luminance distance to white.
    dilated_ext = cv2.dilate(ext.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=1).astype(bool)
    edge_band = dilated_ext & (~ext)
    # Luminance of sub pixels
    lum = (0.299 * sub_rgb[:, :, 0] + 0.587 * sub_rgb[:, :, 1] + 0.114 * sub_rgb[:, :, 2])
    # Only soften pixels in edge_band that are relatively light (blended with white background)
    # The FR165 bezel/strap edge is dark (~30-80), so pixels > 120 in edge_band are partially mixed with white.
    blend_mask = edge_band & (lum > 105)
    # Estimate alpha assuming fg edge ~ 55 gray on average
    fg_est = 55.0
    a_frac = np.clip((255.0 - lum) / (255.0 - fg_est), 0.05, 1.0)
    alpha[blend_mask] = a_frac[blend_mask] * 255.0
    # Un-premultiply color against white background
    for c in range(3):
        ch = sub_rgb[:, :, c]
        decontam = np.clip((ch - (1.0 - a_frac) * 255.0) / np.maximum(a_frac, 0.12), 0.0, 255.0)
        sub_rgb[:, :, c] = np.where(blend_mask, decontam, ch)

    sub[:, :, :3] = sub_rgb.astype(np.uint8)
    sub[:, :, 3] = alpha.astype(np.uint8)

    # Tight crop to non-zero alpha
    nz_y, nz_x = np.where(sub[:, :, 3] > 8)
    tight = Image.fromarray(sub[nz_y.min():nz_y.max() + 1, nz_x.min():nz_x.max() + 1], mode="RGBA")

    # Fit cleanly into uniform 500x750 RGBA canvas with small symmetrical vertical margin (height=740)
    target_w, target_h = 500, 750
    tw, th = tight.size
    scale = min((target_w - 8) / tw, (target_h - 10) / th)
    nw, nh = int(round(tw * scale)), int(round(th * scale))
    resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    out.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2), resized)
    return out


def extract_display_raw(raw_win: Image.Image, crop_box: tuple[int, int, int, int]) -> tuple[Image.Image, float]:
    """The 390x390 display at 1:1 (simulator.json: display at x=86, y=230 of the 572x855 device image fr165.png,
    whose non-white part starts at x=9, y=26), pixels outside the round screen made transparent, plus the share of
    lit pixels (any channel > 8) inside the circle."""
    x0, y0, x1, y1 = crop_box
    canvas = np.array(raw_win.crop((x0, y0, x1, y1)).convert("RGB"))
    rgb = canvas.astype(np.int16)
    non_white = (rgb[:, :, 0] < 240) | (rgb[:, :, 1] < 240) | (rgb[:, :, 2] < 240)
    non_white[:8, :] = False
    non_white[-8:, :] = False
    non_white[:, :8] = False
    non_white[:, -8:] = False
    ys, xs = np.where(non_white)
    dx, dy = int(xs.min()) - 9 + 86, int(ys.min()) - 26 + 230
    disp = canvas[dy:dy + 390, dx:dx + 390]
    yy, xx = np.mgrid[0:390, 0:390]
    inside = (xx - 194.5) ** 2 + (yy - 194.5) ** 2 <= 195 ** 2
    lit = (disp.max(axis=2) > 8) & inside
    rgba = np.dstack([disp, np.where(inside, 255, 0).astype(np.uint8)])
    return Image.fromarray(rgba, mode="RGBA"), float(lit.sum()) / float(inside.sum()) * 100.0


def clear_sim_storage():
    if SIM_DATA_DIR.exists():
        for f in SIM_DATA_DIR.iterdir():
            if f.is_file():
                f.unlink()


def run_sample(flags: list[str]):
    subprocess.run(["node", str(REPO / "pusher" / "sample-snapshot.mjs"), *flags], check=True, env=SNAP_ENV)


def run_monkeydo(sdk: Path, prg: Path):
    subprocess.Popen(
        ["cmd.exe", "/d", "/c", str(sdk / "bin" / "monkeydo.bat"), str(prg), "fr165"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def click_down_button(hwnd: int, crop_box: tuple[int, int, int, int], raw_win: Image.Image):
    """Click the physical DOWN button region on the simulator watch image."""
    # Find the watch bounding box inside the canvas crop to locate DOWN button accurately
    x0, y0, x1, y1 = crop_box
    canvas = np.array(raw_win.crop((x0, y0, x1, y1)))
    rgb = canvas[:, :, :3]
    non_white = (rgb[:, :, 0] < 240) | (rgb[:, :, 1] < 240) | (rgb[:, :, 2] < 240)
    # Ignore outermost 8px frame
    non_white[:8, :] = False
    non_white[-8:, :] = False
    non_white[:, :8] = False
    non_white[:, -8:] = False
    ys, xs = np.where(non_white)
    wx0, wx1 = int(xs.min()), int(xs.max())
    wy0, wy1 = int(ys.min()), int(ys.max())
    # From fr165 simulator.json: bezel is 572x855, DOWN button center is around x=42, y=558 -> (0.073, 0.653)
    # Click on the watch bezel at 7.5% width, 65.5% height relative to watch bbox (inside canvas child)
    cx = int(wx0 + (wx1 - wx0) * 0.065)
    cy = int(wy0 + (wy1 - wy0) * 0.655)
    canvas_hwnd, _ = find_canvas_child(hwnd)
    lparam = (cy << 16) | (cx & 0xFFFF)
    user32.SendMessageW(canvas_hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lparam)
    time.sleep(0.08)
    user32.SendMessageW(canvas_hwnd, WM_LBUTTONUP, 0, lparam)


def main():
    sdk = read_sdk()
    dev_key = read_dev_key()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    TEMP_ROOT.mkdir(parents=True, exist_ok=True)
    only = set(filter(None, os.environ.get("SS_ONLY", "").split(",")))
    raw_too = os.environ.get("SS_RAW") == "1"
    need_face_names = []
    for kind in FACES:
        want = any(os.environ.get(k) == "1" for k in FACE_ENV_ALIASES[kind]) or any(n.startswith(f"{kind}-") for n in only)
        states = FACE_STATES + (FACE_EXTRA_STATES if only else [])
        targets = [f"{kind}-{s}.png" for s in states] + [f"{kind}-aod.png"]
        need_face_names += [n for n in targets if want and (not only or n in only)]
    need_app = (not only) or any(not n.startswith(tuple(f"{k}-" for k in FACES)) for n in only)

    prgs = {}
    if need_app:
        # Build app variants
        variants_spec = [
            ("glance", dict(remove_glance=False, page=0)),
            ("app_p0", dict(remove_glance=True, page=0)),
            ("app_p1", dict(remove_glance=True, page=1)),
            ("app_p2", dict(remove_glance=True, page=2)),
            ("app_settings", dict(remove_glance=True, page=0, open_settings=True)),
            ("app_picker", dict(remove_glance=True, page=0, open_picker=True)),
            ("notif_crit", dict(remove_glance=True, page=0, notif_mode="crit")),
            ("notif_reset", dict(remove_glance=True, page=0, notif_mode="reset")),
        ]
        specs = dict(variants_spec)

    def app_prg(name: str) -> Path:
        # Built on first use, so SS_ONLY only compiles the variants it needs.
        if name not in prgs:
            print(f"Preparing & building {name}...")
            prg = TEMP_ROOT / "bin" / f"{name}.prg"
            build_variant(sdk, dev_key, prepare_variant(name, **specs[name]), prg)
            prgs[name] = prg
        return prgs[name]

    for out_name in need_face_names:
        key = out_name[:-4]  # caliber-normal, halo-aod, ...
        kind, state = key.split("-", 1)
        prg = TEMP_ROOT / "bin" / f"{key}.prg"
        if state == "aod":
            print(f"Preparing & building {key}...")
            build_face_aod_variant(sdk, dev_key, prg, kind)
        else:
            print(f"Building watch face sample '{key}'...")
            build_face_sample(state, prg, kind)
        prgs[key] = prg

    warm = [False]
    dev_srv = None
    hwnd = 0
    ini_backup = TEMP_ROOT / "simulator.ini.bak"
    ini_changed = False
    try:
        # Stop any running simulator, disable the HTTPS check temporarily (restored in finally).
        subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.6)
        if need_app:
            shutil.copy2(SIM_INI, ini_backup)
            ini_changed = True
            ini_txt = SIM_INI.read_text(encoding="utf-8")
            if "UseHttpsRequirements=0" not in ini_txt:
                if not ini_txt.endswith("\n"):
                    ini_txt += "\n"
                SIM_INI.write_text(ini_txt + "UseHttpsRequirements=0\n", encoding="utf-8")

            # Start dev-server (serving SNAP_FILE)
            dev_srv = subprocess.Popen(
                ["node", str(REPO / "pusher" / "dev-server.mjs")],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=SNAP_ENV,
            )

        subprocess.Popen([str(sdk / "bin" / "simulator.exe")])
        for _ in range(30):
            time.sleep(0.4)
            hwnd = find_simulator_hwnd()
            if hwnd:
                break
        if not hwnd:
            raise RuntimeError("Simulator window did not appear")
        user32.ShowWindow(hwnd, SW_MAXIMIZE)
        time.sleep(1.5)

        def snap_and_save(prg_name: str, sample_flags: list[str] | None, out_name: str,
                          clear: bool = True, wait_sec: float = 2.8, press_down: bool = False,
                          seed: bool = False):
            # seed=True: run the step even when SS_ONLY skips it (it prepares a later shot), without saving it.
            save = not only or out_name in only
            if not save and not seed:
                return
            prg = app_prg(prg_name)
            if clear:
                clear_sim_storage()
            if sample_flags is not None:
                run_sample(sample_flags)
            run_monkeydo(sdk, prg)
            time.sleep(wait_sec + (6.0 if not warm[0] else 0.0))
            warm[0] = True
            _, crop_box = find_canvas_child(hwnd)
            if press_down:
                raw_tmp = print_window_image(hwnd)
                click_down_button(hwnd, crop_box, raw_tmp)
                time.sleep(0.8)
            raw = print_window_image(hwnd)
            if not save:
                return
            clean = extract_watch_rgba(raw, crop_box)
            out_path = OUT_DIR / out_name
            clean.save(out_path)
            print(f"Captured {out_name} -> {clean.size} (crop={crop_box})")
            if raw_too and out_name.startswith(tuple(f"{k}-" for k in FACES)):
                disp, lit = extract_display_raw(raw, crop_box)
                disp.save(OUT_DIR / (out_name[:-4] + "-raw.png"))
                print(f"  {out_name[:-4]}-raw.png: lit pixels {lit:.2f}% of the round display")

        # Watch face shots (SS_CALIBER=1 / SS_HALO=1 or SS_ONLY=caliber-... / halo-...)
        for out_name in need_face_names:
            snap_and_save(out_name[:-4], None, out_name, clear=False, wait_sec=3.0)

        if not need_app:
            return

        # 1. Glance normal, critical, stale
        snap_and_save("glance", [], "glance.png")
        snap_and_save("glance", ["--kritis"], "glance-kritis.png")
        snap_and_save("glance", ["--stale", "--laptop-off"], "glance-data-lama.png")

        # 3. App pages 1, 2, 3
        need_menu = not only or "app-settings.png" in only or "app-slot-picker.png" in only
        snap_and_save("app_p0", [], "app.png", seed=need_menu)
        snap_and_save("app_p0", ["--kritis"], "app-kritis.png")
        snap_and_save("app_p1", ["--kritis"], "app-claude.png")
        snap_and_save("app_p2", ["--kritis"], "app-gemini.png")

        # Weekly limit reached (left slot) + an account that only has a weekly limit (right slot)
        snap_and_save("glance", ["--weekly-out"], "glance-weekly.png")
        snap_and_save("app_p0", ["--weekly-out"], "app-weekly.png")
        snap_and_save("app_p1", ["--weekly-out"], "app-weekly-paused.png")
        snap_and_save("app_p2", ["--weekly-out"], "app-weekly-only.png")
        # T3 closed: Claude stays current through its own CLI, Gemini keeps its last numbers
        snap_and_save("app_p0", ["--standalone"], "app-standalone.png")

        # 4. Settings menu & Left slot picker (keep seeded multi-provider snapshot in Storage!)
        snap_and_save("app_settings", None, "app-settings.png", clear=False, wait_sec=2.2)
        snap_and_save("app_picker", None, "app-slot-picker.png", clear=False, wait_sec=2.2)

        # 5. Notifications (critical preview, detail via DOWN, reset preview)
        snap_and_save("notif_crit", ["--kritis"], "notifikasi.png", clear=True, wait_sec=2.8)
        snap_and_save("notif_crit", ["--kritis"], "notifikasi-detail.png", clear=True, wait_sec=2.8, press_down=True)
        snap_and_save("notif_reset", ["--pct=2,81,12,5"], "notifikasi-reset.png", clear=True, wait_sec=2.8)

        # Extra check shots (spent quota, notification bodies), not used by the README.
        extra = os.environ.get("SS_EXTRA") == "1"
        if extra:
            snap_and_save("app_p2", ["--standalone"], "x-app-standalone-gemini.png")
            snap_and_save("glance", ["--pct=100,95,35,72"], "x-glance-habis.png")
            snap_and_save("app_p0", ["--pct=100,95,35,72"], "x-app-habis.png")
            snap_and_save("app_p1", ["--pct=100,95,35,72"], "x-app-claude-habis.png")
            snap_and_save("notif_crit", ["--pct=100,95,35,72"], "x-notif-habis.png", clear=True, wait_sec=2.8)
            snap_and_save("notif_reset", ["--pct=2,81,12,5"], "x-notif-reset-detail.png", clear=True, wait_sec=2.8, press_down=True)
            snap_and_save("notif_crit", ["--pct=96,91,94,93"], "x-notif-week-detail.png", clear=True, wait_sec=2.8, press_down=True)

        # 6. Stale data, then App error (error icon + data age footer): the stale step seeds Storage for the error shot
        # (also when SS_ONLY asks for app-error.png alone), then the snapshot is removed so the next fetch is a
        # 404, after waiting 65 s so Fetch.secondsSince("ok") >= 60.
        need_error = not only or "app-error.png" in only
        snap_and_save("app_p0", ["--stale", "--laptop-off"], "app-data-lama.png", seed=need_error)
        t_stale = time.time()
        if not need_error:
            return
        # Note: clear=False preserves the stale snapshot in Storage
        if SNAP_FILE.exists():
            SNAP_FILE.unlink()
        rem = 65.0 - (time.time() - t_stale)
        if rem > 0:
            print(f"Waiting {rem:.1f}s for Fetch.secondsSince('ok') >= 60...")
            time.sleep(rem)
        snap_and_save("app_p0", None, "app-error.png", clear=False, wait_sec=2.8)

    finally:
        # Clean teardown: close simulator, kill dev-server, restore simulator.ini
        try:
            if hwnd:
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
                time.sleep(0.5)
        except Exception:
            pass
        subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if dev_srv is not None:
            dev_srv.terminate()
            try:
                dev_srv.wait(timeout=3)
            except Exception:
                dev_srv.kill()

        if ini_changed and ini_backup.exists():
            shutil.copy2(ini_backup, SIM_INI)
            print("Restored simulator.ini from backup")

    print("DONE capturing all screenshots!")


if __name__ == "__main__":
    main()
