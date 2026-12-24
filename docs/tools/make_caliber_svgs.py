#!/usr/bin/env python3
"""Generate the theme-aware README Caliber watch face schematics docs/media/caliber-anatomy-{dark,light}.svg.

  python docs/tools/make_caliber_svgs.py
"""
import base64
import math
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CLAUDE_MONO_B64 = base64.b64encode(
    (REPO / "caliber" / "resources" / "drawables" / "logo_claude_mono.png").read_bytes()
).decode("ascii")
GEMINI_MONO_B64 = base64.b64encode(
    (REPO / "caliber" / "resources" / "drawables" / "logo_gemini_mono.png").read_bytes()
).decode("ascii")

# Canvas & watch bezel geometry (viewBox 0 0 980 390)
W, H = 980, 390
CX, CY = 490.0, 166.0
R_BEZEL = 144.0
R_OLED = 134.0
SCALE = R_OLED / 195.0  # native 390x390 Caliber dial -> 268x268 OLED

# Caliber palette (from docs/desain-watchface.md & caliber/source/T3FaceView.mc)
C_DIAL = 195.0
WEEK_DOT_DY = 14.0  # weekly critical dot: pixels below the subdial centre (T3FaceView.drawSub)
RH = "#F2F2EE"
TC = "#D97757"
HC = "#A8ACB2"
LV_OK = "#2EA066"
LV_WARN = "#E5A23D"
LV_CRIT = "#E5484D"

# Sample state shown in anatomy diagram:
# Time 7:09 (+ animated second hand starting at 25s / 150 deg) keeps all 4 dial zones unobstructed
# and places the hour hand naturally beside Left 3 ("Rhodium block hands") while minute hand's
# terracotta tip shines cleanly at ~1:48 with its 3px black halo grazing the Gemini subdial rim.
HOUR, MINUTE, SEC_START = 7, 9, 25
DOW, DAY = "THU", "17"
HR = 82
BATT = 78
CLAUDE_5H, CLAUDE_7D = 10, 48
GEMINI_5H, GEMINI_7D = 88, 6  # weekly <= 10 -> shows red weekly alert dot

THEMES = {
    "dark": {
        "bezel_outer": "#21262D",
        "bezel_mid": "#161B22",
        "bezel_stroke": "#30363D",
        "title": "#E6EDF3",
        "sub": "#8B949E",
        "leader": "#6E7681",
        "dot": "#8B949E",
        "pill_bg": "#161B22",
        "pill_stroke": "#30363D",
        "pill_txt": "#C9D1D9",
        "pill_hl": "#E6EDF3",
        "accent_ring": "#E6EDF3",
    },
    "light": {
        "bezel_outer": "#E5E7EB",
        "bezel_mid": "#D8DEE4",
        "bezel_stroke": "#D0D7DE",
        "title": "#1F2328",
        "sub": "#57606A",
        "leader": "#8C959F",
        "dot": "#57606A",
        "pill_bg": "#F6F8FA",
        "pill_stroke": "#D0D7DE",
        "pill_txt": "#57606A",
        "pill_hl": "#1F2328",
        "accent_ring": "#FFFFFF",
    },
}


def pt(cx: float, cy: float, r: float, deg: float) -> tuple[float, float]:
    """Design angle: 0 = 12 o'clock, clockwise."""
    rad = math.radians(deg)
    return cx + r * math.sin(rad), cy - r * math.cos(rad)


def to_svg(wx: float, wy: float) -> tuple[float, float]:
    """Map native 390x390 watch coordinate to main 980x390 SVG coordinate."""
    return CX + (wx - C_DIAL) * SCALE, CY + (wy - C_DIAL) * SCALE


def sub_angle(pct: float) -> float:
    """270 deg scale from 225 deg (0%) clockwise to 495 deg (100%)."""
    return 225.0 + 2.7 * pct


def arc_path(cx: float, cy: float, r: float, p0: float, p1: float) -> str:
    a0, a1 = sub_angle(p0), sub_angle(p1)
    x0, y0 = pt(cx, cy, r, a0)
    x1, y1 = pt(cx, cy, r, a1)
    large = 1 if (a1 - a0) > 180.0 else 0
    return f"M{x0:.2f},{y0:.2f} A{r:.2f},{r:.2f} 0 {large} 1 {x1:.2f},{y1:.2f}"


def rect_poly(cx: float, cy: float, deg: float, r0: float, r1: float, hw: float) -> str:
    rad = math.radians(deg)
    dx, dy = math.sin(rad), -math.cos(rad)
    nx, ny = -dy * hw, dx * hw
    pts = [
        (cx + dx * r0 - nx, cy + dy * r0 - ny),
        (cx + dx * r1 - nx, cy + dy * r1 - ny),
        (cx + dx * r1 + nx, cy + dy * r1 + ny),
        (cx + dx * r0 + nx, cy + dy * r0 + ny),
    ]
    return " ".join(f"{x:.2f},{y:.2f}" for x, y in pts)


def needle_poly(cx: float, cy: float, deg: float, length: float, tail: float, hw: float, tip_hw: float = 0.6) -> str:
    rad = math.radians(deg)
    dx, dy = math.sin(rad), -math.cos(rad)
    bx, by = cx - dx * tail, cy - dy * tail
    tx, ty = cx + dx * length, cy + dy * length
    pts = [
        (bx - dy * hw, by + dx * hw),
        (tx - dy * tip_hw, ty + dx * tip_hw),
        (tx + dy * tip_hw, ty - dx * tip_hw),
        (bx + dy * hw, by - dx * hw),
    ]
    return " ".join(f"{x:.2f},{y:.2f}" for x, y in pts)


def ecg_points(x0: float, w: float, y: float, amp: float, beats: int) -> list[tuple[float, float]]:
    """Exact PQRST waveform from face/source/Ecg.mc."""
    beat = [
        (0.0, 0.0), (0.18, 0.0), (0.24, -0.2), (0.30, 0.0),
        (0.40, 0.0), (0.44, 0.15), (0.50, -1.0), (0.56, 0.45),
        (0.60, 0.0), (0.72, 0.0), (0.82, -0.25), (0.92, 0.0), (1.0, 0.0),
    ]
    bw = w / beats
    out: list[tuple[float, float]] = []
    for k in range(beats):
        for i, (u, v) in enumerate(beat):
            if (k > 0 and i == 0) or (beats > 1 and i in (1, 2)):
                continue
            out.append((x0 + k * bw + u * bw, y + v * amp))
    return out


def level_color(v: int) -> str:
    return LV_CRIT if v <= 10 else (LV_WARN if v <= 30 else LV_OK)


def render_dial_base() -> str:
    lines: list[str] = []
    # Rehaut
    lines.append(f'    <circle cx="{C_DIAL}" cy="{C_DIAL}" r="193" fill="none" stroke="#222222" stroke-width="1" />')
    # Minute track
    for i in range(60):
        if i % 5 == 0:
            continue
        x0, y0 = pt(C_DIAL, C_DIAL, 184, i * 6)
        x1, y1 = pt(C_DIAL, C_DIAL, 190, i * 6)
        lines.append(
            f'    <line x1="{x0:.2f}" y1="{y0:.2f}" x2="{x1:.2f}" y2="{y1:.2f}" stroke="#686868" stroke-width="1.2" />'
        )
    # Flat hour indices (no 3/9; 6 shorter)
    for hh in range(1, 12):
        if hh in (3, 9):
            continue
        r0 = 172 if hh == 6 else 166
        lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, hh * 30, r0, 183, 1.75)}" fill="#D8D8D4" />')
    # Double 12 o'clock + terracotta pip
    for off in (-2.2, 2.2):
        lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, off, 160, 183, 1.5)}" fill="#D8D8D4" />')
    lines.append(f'    <circle cx="{C_DIAL}" cy="{C_DIAL - 188}" r="2.2" fill="{TC}" />')
    return "\n".join(lines)


def render_subdial(cx: float, v: int, week: int, logo_b64: str, logo_opacity: float = 0.85) -> str:
    cy, r = C_DIAL, 60.0
    col = level_color(v)
    lines: list[str] = []
    lines.append(f'    <circle cx="{cx}" cy="{cy}" r="{r}" fill="#0B0C0E" stroke="#282B30" stroke-width="2" />')
    for k in range(4):
        lines.append(f'    <circle cx="{cx}" cy="{cy}" r="{14 + k * 7}" fill="none" stroke="#15171A" stroke-width="1" />')
    # Full track + 0-10% redline + active arc
    lines.append(f'    <path d="{arc_path(cx, cy, r - 5, 0, 100)}" fill="none" stroke="#202226" stroke-width="3" />')
    lines.append(f'    <path d="{arc_path(cx, cy, r - 5, 0, 10)}" fill="none" stroke="#4A1719" stroke-width="3" />')
    if v > 0:
        lines.append(f'    <path d="{arc_path(cx, cy, r - 5, 0, v)}" fill="none" stroke="{col}" stroke-width="3" />')
    # 11 precision ticks (every 10%)
    for i in range(11):
        big = i % 5 == 0
        a = sub_angle(i * 10)
        tc = "#6E2427" if i == 1 else ("#808080" if big else "#4A4A4A")
        if big:
            lines.append(f'    <polygon points="{rect_poly(cx, cy, a, r - 17, r - 9, 0.8)}" fill="{tc}" />')
        else:
            x0, y0 = pt(cx, cy, r - 13, a)
            x1, y1 = pt(cx, cy, r - 9, a)
            lines.append(f'    <line x1="{x0:.2f}" y1="{y0:.2f}" x2="{x1:.2f}" y2="{y1:.2f}" stroke="{tc}" stroke-width="1.1" />')
    # Official monochrome logo
    lines.append(
        f'    <image href="data:image/png;base64,{logo_b64}" x="{cx - 9}" y="{cy - 37}" '
        f'width="18" height="18" opacity="{logo_opacity}" />'
    )
    # Tapered trapezoidal needle + hub
    nc = col if v <= 30 else HC
    lines.append(f'    <polygon points="{needle_poly(cx, cy, sub_angle(v), r - 16, 9, 2.2)}" fill="{nc}" />')
    lines.append(f'    <circle cx="{cx}" cy="{cy}" r="3.2" fill="{HC}" />')
    lines.append(f'    <circle cx="{cx}" cy="{cy}" r="1.1" fill="#000000" />')
    # Readout number
    num_col = col if v <= 30 else "#EDEDEA"
    num_y = cy + 43
    lines.append(
        f'    <text class="dial-mono" x="{cx}" y="{num_y}" text-anchor="middle" '
        f'font-size="24" font-weight="600" fill="{num_col}">{v}</text>'
    )
    # Weekly critical dot (<= 10% left): on the subdial's vertical axis, just below the needle pivot
    # (cy + 14, between the hub and the number), same spot as drawSub() in face/source/T3FaceView.mc.
    if week <= 10:
        dy = cy + WEEK_DOT_DY
        lines.append(f'    <circle cx="{cx}" cy="{dy}" r="4.5" fill="#0B0C0E" />')
        lines.append(f'    <circle cx="{cx}" cy="{dy}" r="3.5" fill="{LV_CRIT}" />')
    return "\n".join(lines)


def render_top_block() -> str:
    x0, w_ecg, y_ecg = C_DIAL - 36.0, 72.0, 114.0
    beats = 1 if HR < 75 else (2 if HR < 125 else 3)
    pts = ecg_points(x0, w_ecg, y_ecg, 10.0, beats)
    d_path = "M" + " L".join(f"{x:.2f},{y:.2f}" for x, y in pts)

    lines: list[str] = []
    # Day + Date
    lines.append(
        f'    <text class="dial-cond" x="{C_DIAL}" y="66" text-anchor="middle" '
        f'font-size="15" font-weight="600" letter-spacing="2">'
        f'<tspan fill="#9CA0A6">{DOW} </tspan><tspan fill="{RH}">{DAY}</tspan></text>'
    )
    # HR + BPM centered pair
    lines.append(
        f'    <text x="{C_DIAL}" y="96" text-anchor="middle">'
        f'<tspan class="dial-mono" font-size="22" font-weight="600" fill="#DCDBD6">{HR}</tspan>'
        f'<tspan class="dial-cond" font-size="12" font-weight="600" letter-spacing="1.6" fill="#8E8A86" dx="5">BPM</tspan>'
        f'</text>'
    )
    # Base 3-stage terracotta ECG trace
    lines.append(
        f'    <path d="{d_path}" fill="none" stroke="url(#ecgGrad)" stroke-width="1.6" '
        f'stroke-linecap="round" stroke-linejoin="round" />'
    )
    # Animated glowing pulse sweeping along the exact PQRST trace
    lines.append(
        f'    <path class="ecg-sweep" d="{d_path}" pathLength="100" fill="none" stroke="#F2C4B4" '
        f'stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />'
    )
    # Pulsing monitor cursor dot at right head
    lines.append(f'    <circle class="ecg-halo" cx="{x0 + w_ecg:.1f}" cy="{y_ecg:.1f}" r="4.5" fill="{TC}" />')
    lines.append(f'    <circle class="ecg-dot" cx="{x0 + w_ecg:.1f}" cy="{y_ecg:.1f}" r="2.2" fill="#F2C4B4" />')
    return "\n".join(lines)


def render_bottom_block() -> str:
    lit = min(10, max(1, (BATT + 5) // 10))
    x0 = C_DIAL - 36.0
    lines: list[str] = []
    for i in range(10):
        lead = i == lit - 1
        hh = 10.0 if lead else 7.0
        col = "#C8CCD2" if lead else ("#7C8188" if i < lit else "#2E323A")
        bx = x0 + i * 7.6
        lines.append(
            f'    <rect x="{bx:.2f}" y="{282.0 - hh / 2:.2f}" width="3.6" height="{hh:.1f}" rx="0.6" fill="{col}" />'
        )
    lines.append(
        f'    <text class="dial-mono" x="{C_DIAL}" y="311" text-anchor="middle" '
        f'font-size="20" font-weight="600" fill="#B4B8BE">{BATT}</text>'
    )
    lines.append(
        f'    <text class="dial-cond" x="{C_DIAL}" y="330" text-anchor="middle" '
        f'font-size="12" font-weight="600" letter-spacing="2.4" fill="#858990">PWR</text>'
    )
    return "\n".join(lines)


def render_hands() -> str:
    h_deg = ((HOUR % 12) + MINUTE / 60.0) * 30.0
    m_deg = MINUTE * 6.0
    lines: list[str] = []

    # Hour hand (rhodium block + 3 px black halo)
    lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, h_deg, 0, 98, 6.25)}" fill="#000000" />')
    lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, h_deg, 0, 95, 3.25)}" fill="{RH}" />')

    # Minute hand (rhodium block + 3 px black halo + 10 px terracotta tip)
    lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, m_deg, 0, 171, 5.0)}" fill="#000000" />')
    lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, m_deg, 0, 168, 2.0)}" fill="{RH}" />')
    lines.append(f'    <polygon points="{rect_poly(C_DIAL, C_DIAL, m_deg, 158, 168, 2.0)}" fill="{TC}" />')

    # Smooth CSS-animated terracotta second hand (rotated around watch center 195,195)
    lines.append('    <g class="sec-hand">')
    lines.append(f'      <polygon points="{rect_poly(C_DIAL, C_DIAL, 0, -24, 190, 0.9)}" fill="{TC}" />')
    # 8-second light trail just outside the minute track, fading behind a bright head (like the EKG sweep)
    for i in range(12):
        a0, a1 = math.radians(-4 * (i + 1)), math.radians(-4 * i)
        x0, y0 = C_DIAL + 191 * math.sin(a0), C_DIAL - 191 * math.cos(a0)
        x1, y1 = C_DIAL + 191 * math.sin(a1), C_DIAL - 191 * math.cos(a1)
        lines.append(
            f'      <path d="M{x0:.2f} {y0:.2f}A191 191 0 0 1 {x1:.2f} {y1:.2f}" fill="none" '
            f'stroke="{TC}" stroke-width="2" stroke-opacity="{((12 - i) / 12) ** 2:.2f}" />'
        )
    lines.append(f'      <circle cx="{C_DIAL}" cy="{C_DIAL - 191}" r="2.5" fill="#F2C4B4" />')
    lines.append("    </g>")

    # Center pinion
    lines.append(f'    <circle cx="{C_DIAL}" cy="{C_DIAL}" r="7.5" fill="{RH}" />')
    lines.append(f'    <circle cx="{C_DIAL}" cy="{C_DIAL}" r="5" fill="#000000" />')
    lines.append(f'    <circle cx="{C_DIAL}" cy="{C_DIAL}" r="3" fill="{TC}" />')
    return "\n".join(lines)


def build_svg(mode: str) -> str:
    t = THEMES[mode]
    sec_deg0 = SEC_START * 6
    sec_deg1 = sec_deg0 + 360

    # Compute exact SVG target points for all 6 callouts (verified non-crossing, elbows outside R_BEZEL=144)
    # Left 1 -> beside HR/EKG block (clear of EKG left start at x=159)
    l1_tx, l1_ty = to_svg(152.0, 99.0)
    # Left 2 -> left edge of Claude 5h subdial arc
    l2_tx, l2_ty = to_svg(51.0, 195.0)
    # Left 3 -> lower-left rhodium block hour hand (7:09, k=72)
    h_deg = ((HOUR % 12) + MINUTE / 60.0) * 30.0
    hx, hy = pt(C_DIAL, C_DIAL, 72.0, h_deg)
    l3_tx, l3_ty = to_svg(hx, hy)

    # Right 1 -> green arc of Gemini 5h subdial (at ~72% -> 59.4 deg, well clear of minute hand tip)
    gx, gy = pt(284.0, C_DIAL, 55.0, sub_angle(72.0))
    r1_tx, r1_ty = to_svg(gx, gy)
    # Right 2 -> precision ring around the red weekly alert dot, on the Gemini subdial axis under its pivot
    wd_sx, wd_sy = to_svg(284.0, C_DIAL + WEEK_DOT_DY)
    r2_ring_r = 5.0
    # The leader drops to the dot's height outside the subdial and then runs level into the ring, so it
    # passes between the Gemini needle (above) and the number (below) instead of crossing the needle.
    r2_end_x = wd_sx + r2_ring_r
    # Right 3 -> just off the right end of 10-bar battery meter (10th bar ends at x=231)
    r3_tx, r3_ty = to_svg(237.0, 282.0)

    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Anatomy of the T3 Gauge Caliber chronograph watch face on Forerunner 165">
  <defs>
    <clipPath id="oledClip">
      <circle cx="{C_DIAL}" cy="{C_DIAL}" r="195" />
    </clipPath>
    <linearGradient id="ecgGrad" x1="159" y1="0" x2="231" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#502C22" />
      <stop offset="35%" stop-color="#8A4A38" />
      <stop offset="72%" stop-color="#D97757" />
      <stop offset="100%" stop-color="#D97757" />
    </linearGradient>
  </defs>
  <style>
    .sans {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }}
    .mono {{ font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }}
    .dial-mono {{ font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }}
    .dial-cond {{ font-family: "Roboto Condensed", "Arial Narrow", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }}
    .lbl-title {{ fill: {t['title']}; font-size: 13px; font-weight: 600; }}
    .lbl-sub {{ fill: {t['sub']}; font-size: 11px; }}
    .leader {{ fill: none; stroke: {t['leader']}; stroke-width: 1; }}
    .anchor {{ fill: {t['dot']}; }}
    .anchor-dial {{ fill: #E6EDF3; stroke: #000000; stroke-width: 1.5; }}
    .anchor-ring {{ fill: none; stroke: {t['accent_ring']}; stroke-width: 1.25; }}
    .legend-box {{ fill: {t['pill_bg']}; stroke: {t['pill_stroke']}; stroke-width: 1; }}
    .legend-txt {{ fill: {t['pill_txt']}; font-size: 11px; }}
    .legend-hl {{ fill: {t['pill_hl']}; font-weight: 600; }}

    .ecg-sweep {{
      stroke-dasharray: 22 100;
      stroke-dashoffset: 122;
      animation: ecgSweep 2.4s cubic-bezier(0.35, 0, 0.25, 1) infinite;
    }}
    .ecg-dot {{
      animation: ecgDot 2.4s ease-in-out infinite;
    }}
    .ecg-halo {{
      opacity: 0;
      animation: ecgHalo 2.4s ease-out infinite;
    }}
    .sec-hand {{
      transform-origin: {C_DIAL}px {C_DIAL}px;
      transform: rotate({sec_deg0}deg);
      animation: secSweep 60s linear infinite;
    }}
    @keyframes ecgSweep {{
      0% {{ stroke-dashoffset: 122; opacity: 0; }}
      10% {{ opacity: 0.95; }}
      82% {{ stroke-dashoffset: -12; opacity: 0.95; }}
      95%, 100% {{ stroke-dashoffset: -12; opacity: 0; }}
    }}
    @keyframes ecgDot {{
      0%, 70%, 100% {{ opacity: 0.78; }}
      82% {{ opacity: 1; }}
    }}
    @keyframes ecgHalo {{
      0%, 72% {{ opacity: 0; }}
      82% {{ opacity: 0.48; }}
      100% {{ opacity: 0; }}
    }}
    @keyframes secSweep {{
      from {{ transform: rotate({sec_deg0}deg); }}
      to {{ transform: rotate({sec_deg1}deg); }}
    }}
    @media (prefers-reduced-motion: reduce) {{
      .ecg-sweep, .ecg-dot, .ecg-halo, .sec-hand {{ animation: none; }}
      .ecg-sweep {{ opacity: 0; }}
      .ecg-halo {{ opacity: 0; }}
      .ecg-dot {{ opacity: 1; }}
    }}
  </style>

  <!-- Forerunner 165 dark bezel & circular AMOLED face -->
  <circle cx="{CX:.0f}" cy="{CY:.0f}" r="{R_BEZEL:.0f}" fill="{t['bezel_outer']}" stroke="{t['bezel_stroke']}" stroke-width="1.5" />
  <circle cx="{CX:.0f}" cy="{CY:.0f}" r="{R_OLED + 4:.0f}" fill="#0D0F12" stroke="#1F242A" stroke-width="1" />
  <circle cx="{CX:.0f}" cy="{CY:.0f}" r="{R_OLED:.0f}" fill="#000000" />

  <!-- Authentic Caliber chronograph watch face (native 390x390 scaled cleanly to OLED) -->
  <g transform="translate({CX:.2f}, {CY:.2f}) scale({SCALE:.6f}) translate(-{C_DIAL}, -{C_DIAL})" clip-path="url(#oledClip)">
{render_dial_base()}
{render_subdial(106.0, CLAUDE_5H, CLAUDE_7D, CLAUDE_MONO_B64, 0.82)}
{render_subdial(284.0, GEMINI_5H, GEMINI_7D, GEMINI_MONO_B64, 0.96)}
{render_top_block()}
{render_bottom_block()}
{render_hands()}
  </g>

  <!-- Left callouts (elbows strictly outside bezel, zero crossings) -->
  <!-- Left 1: Day, date & live HR -->
  <text class="sans lbl-title" x="296" y="66" text-anchor="end">Day, date &amp; live HR</text>
  <text class="sans lbl-sub" x="296" y="83" text-anchor="end">Garmin native complication · sweeping EKG</text>
  <polyline class="leader" points="306,70 364,70 {l1_tx:.1f},{l1_ty:.1f}" />
  <circle class="anchor" cx="306" cy="70" r="2.5" />
  <circle class="anchor-dial" cx="{l1_tx:.1f}" cy="{l1_ty:.1f}" r="3.5" />

  <!-- Left 2: Claude 5h subdial -->
  <text class="sans lbl-title" x="296" y="162" text-anchor="end">Claude 5h subdial</text>
  <text class="sans lbl-sub" x="296" y="179" text-anchor="end">270° arc · 0–10% redline · auto-swaps around hands</text>
  <polyline class="leader" points="306,166 {l2_tx:.1f},{l2_ty:.1f}" />
  <circle class="anchor" cx="306" cy="166" r="2.5" />
  <circle class="anchor-dial" cx="{l2_tx:.1f}" cy="{l2_ty:.1f}" r="3.5" />

  <!-- Left 3: Rhodium block hands -->
  <text class="sans lbl-title" x="296" y="256" text-anchor="end">Rhodium block hands</text>
  <text class="sans lbl-sub" x="296" y="273" text-anchor="end">3 px black halo · terracotta cursor tip</text>
  <polyline class="leader" points="306,260 364,260 {l3_tx:.1f},{l3_ty:.1f}" />
  <circle class="anchor" cx="306" cy="260" r="2.5" />
  <circle class="anchor-dial" cx="{l3_tx:.1f}" cy="{l3_ty:.1f}" r="3.5" />

  <!-- Right callouts (elbows strictly outside bezel, zero crossings) -->
  <!-- Right 1: Gemini 5h subdial -->
  <text class="sans lbl-title" x="684" y="66" text-anchor="start">Gemini 5h subdial</text>
  <text class="sans lbl-sub" x="684" y="83" text-anchor="start">Private complication · zero extra network fetches</text>
  <polyline class="leader" points="674,70 618,70 {r1_tx:.1f},{r1_ty:.1f}" />
  <circle class="anchor" cx="674" cy="70" r="2.5" />
  <circle class="anchor-dial" cx="{r1_tx:.1f}" cy="{r1_ty:.1f}" r="3.5" />

  <!-- Right 2: Weekly alert dot (ringed so the red dot remains clearly visible) -->
  <text class="sans lbl-title" x="684" y="162" text-anchor="start">Weekly alert dot</text>
  <text class="sans lbl-sub" x="684" y="179" text-anchor="start">Under the pivot · only when 7-day quota ≤ 10% left</text>
  <polyline class="leader" points="674,166 644,166 630,{wd_sy:.1f} {r2_end_x:.1f},{wd_sy:.1f}" />
  <circle class="anchor" cx="674" cy="166" r="2.5" />
  <circle class="anchor-ring" cx="{wd_sx:.1f}" cy="{wd_sy:.1f}" r="{r2_ring_r:.1f}" />

  <!-- Right 3: 10-bar battery meter -->
  <text class="sans lbl-title" x="684" y="256" text-anchor="start">10-bar battery meter</text>
  <text class="sans lbl-sub" x="684" y="273" text-anchor="start">Orange LOW ≤ 10% · swaps to stale age &gt; 30m</text>
  <polyline class="leader" points="674,260 618,260 {r3_tx:.1f},{r3_ty:.1f}" />
  <circle class="anchor" cx="674" cy="260" r="2.5" />
  <circle class="anchor-dial" cx="{r3_tx:.1f}" cy="{r3_ty:.1f}" r="3.5" />

  <!-- Bottom legend pill (matches dial-anatomy width 860) -->
  <rect class="legend-box" x="60" y="334" width="860" height="38" rx="8" />
  <text class="sans legend-txt" x="490" y="357" text-anchor="middle">
    <tspan class="legend-hl">Always-on</tspan> ~3% lit pixels&#160;&#160;·&#160;&#160;<tspan class="legend-hl">4-step</tspan> burn-in shift&#160;&#160;·&#160;&#160;<tspan class="legend-hl">Touch &amp; hold</tspan> opens app&#160;&#160;·&#160;&#160;<tspan fill="{LV_CRIT}" font-weight="600">●</tspan> Red = critical quota only
  </text>
</svg>
"""


def main() -> None:
    for mode in ("dark", "light"):
        out = REPO / "docs" / "media" / f"caliber-anatomy-{mode}.svg"
        out.write_text(build_svg(mode), encoding="utf-8", newline="\n")
        print("Wrote", out)


if __name__ == "__main__":
    main()
