#!/usr/bin/env python3
"""
Fast design loop for the watch faces (Windows only): one simulator run per face steps through many sample states,
one per second, and saves the 390x390 display of each at 1:1 plus a contact sheet.

  python docs/tools/cycle_faces.py [--rev <commit>] <out folder> [caliber|halo] [state[@HHMM][:aod] ...]

--rev draws the faces of that commit with the same sample data. Without states, a default set is used. Prints the lit-pixel share and the draw time of a full redraw per state (simulator
time, only comparable with other simulator runs). States come from SAMPLES in watch/build.mjs; sample numbers only.
"""
import json
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_sim as cs  # noqa: E402

DEFAULT = ["normal", "low", "spent", "weekly", "stale", "est", "same", "samew", "blocked", "blockedmix", "empty", "normal:aod",
           "same:aod", "spent:aod"]


def samples() -> dict:
    js = ("import('./watch/build.mjs').then(({SAMPLES: S, samplePayload: P}) => { const now = Math.floor(Date.now() / 1000);"
          "const rel = (u, m) => (u < 0 ? 0 : now + m * 60); const o = {};"
          "for (const [k, s] of Object.entries(S)) { if (!s) { o[k] = ['', -1, 78, 820, -1]; continue; }"
          "const [a, c, cr, w, wr, g, gr, x, xr] = s;"
          "o[k] = [P(now, a, [c, rel(c, cr), w, rel(w, wr)], [g, rel(g, gr), x, rel(x, xr)], s[13]), ...s.slice(9, 13)]; }"
          "console.log(JSON.stringify(o)); })")
    return json.loads(subprocess.run(["node", "-e", js], cwd=cs.REPO, capture_output=True, text=True, check=True).stdout)


def build(kind: str, states: list[str], dev_key: str, sdk: Path, rev: str) -> Path:
    _, _, _, view_file, _ = cs.FACES[kind]
    vdir = cs.face_tree(rev, kind, cs.TEMP_ROOT / "variants" / f"{kind}_cycle")
    data, rows = samples(), []
    for st in states:
        m = re.fullmatch(r"(\w+)(?:@(\d{4}))?(:aod)?", st)
        pay, hr, batt, clock, sec = data[m[1]]
        rows.append(f'["{pay}", {hr}, {batt}, {int(m[2]) if m[2] else clock}, {sec}, {"true" if m[3] else "false"}]')
    (vdir / "source-sample" / "Sample.mc").write_text(
        "import Toybox.Lang;\nimport Toybox.System;\n\nmodule Sample {\n    const ROWS = [" + ",\n        ".join(rows) + "];\n"
        "    var PAYLOAD as String = \"\";\n    var HR as Number = -1;\n    var BATT as Number = -1;\n    var CLOCK as Number = 1009;\n"
        "    var SEC as Number = -1;\n    var AOD as Boolean = false;\n    var I as Number = -1;\n    const FORCE = true;\n"
        "    function next() as Void {\n        I = (I + 1) % ROWS.size();\n        var r = ROWS[I] as Array;\n"
        "        PAYLOAD = r[0] as String;\n        HR = r[1] as Number;\n        BATT = r[2] as Number;\n        CLOCK = r[3] as Number;\n"
        "        SEC = r[4] as Number;\n        AOD = r[5] as Boolean;\n    }\n}\n", encoding="utf-8")
    view = vdir / "source" / view_file
    txt = view.read_text(encoding="utf-8")
    head = "    function onUpdate(dc as Graphics.Dc) as Void {\n"
    assert head in txt
    # Only the once-per-second check is forced: every state is drawn on top of the previous one, as on the watch.
    reset = "        _tick = null;\n" if kind == "caliber" else ""
    txt = txt.replace(head, "    function onUpdate(dc as Graphics.Dc) as Void {\n        Sample.next();\n        _awake = !Sample.AOD;\n" + reset
                      + "        var t0 = System.getTimer();\n        draw1(dc);\n"
                      "        System.println(\"STATE \" + Sample.I + \" \" + (System.getTimer() - t0) + \" \" + System.getSystemStats().usedMemory);\n    }\n\n"
                      "    function draw1(dc as Graphics.Dc) as Void {\n", 1)
    view.write_text(txt, encoding="utf-8")
    prg = cs.TEMP_ROOT / "bin" / f"{kind}_cycle.prg"
    cs.build_variant(sdk, dev_key, vdir, prg)
    return prg


def main() -> None:
    args = sys.argv[1:]
    rev = "."
    if args[0] == "--rev":
        rev = args[1]
        del args[:2]
    out = Path(args.pop(0))
    out.mkdir(parents=True, exist_ok=True)
    kinds = [args.pop(0)] if args and args[0] in cs.FACES else list(cs.FACES)
    states = args or DEFAULT
    sdk, key = cs.read_sdk(), cs.read_dev_key()
    with ThreadPoolExecutor(1) as ex:  # dua monkeyc bersamaan saling merusak berkas sementara
        prgs = dict(zip(kinds, ex.map(lambda k: build(k, states, key, sdk, rev), kinds)))
    subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], capture_output=True)
    sim = subprocess.Popen([str(sdk / "bin" / "simulator.exe")])
    try:
        hwnd = 0
        while not hwnd:
            time.sleep(0.3)
            hwnd = cs.find_simulator_hwnd()
        cs.user32.ShowWindow(hwnd, cs.SW_MAXIMIZE)
        time.sleep(1.5)
        for kind in kinds:
            lines: queue.Queue = queue.Queue()

            def start() -> None:
                run = subprocess.Popen(["cmd.exe", "/d", "/c", str(sdk / "bin" / "monkeydo.bat"), str(prgs[kind]), "fr165"],
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                threading.Thread(target=lambda: [lines.put(x) for x in run.stdout], daemon=True).start()

            start()
            got: dict[int, Image.Image] = {}
            end = time.time() + 25 + 2.5 * len(states)
            while len(got) < len(states) and time.time() < end:
                try:
                    line = lines.get(timeout=1)
                except queue.Empty:
                    continue
                m = re.match(r"STATE (\d+) (\d+) (\d+)", line)
                if "Exception in thread" in line:
                    start()  # output of another app's background event breaks monkeydo; the face keeps running
                    end += 10
                    continue
                if not m:
                    if line.strip() and not line.strip().startswith("at "):
                        print("  sim:", line.strip())
                    continue
                i = int(m[1])
                time.sleep(0.35)
                _, box = cs.find_canvas_child(hwnd)
                disp, lit = cs.extract_display_raw(cs.print_window_image(hwnd), box)
                if i in got or not lines.empty():
                    continue  # already captured, or the next state has started drawing
                got[i] = disp
                name = states[i].replace("@", "-").replace(":", "-")
                disp.save(out / f"{kind}-{name}.png")
                print(f"{kind}-{name}: lit {lit:.2f}%  redraw {m[2]} ms  heap {int(m[3]) / 1024:.1f} KB")
            if len(got) < len(states):
                print(f"{kind}: missing {[states[i] for i in range(len(states)) if i not in got]}")
            cols = min(4, len(states))
            sheet = Image.new("RGB", (cols * 398, ((len(states) + cols - 1) // cols) * 410), (60, 60, 60))
            d = ImageDraw.Draw(sheet)
            for i, im in got.items():
                x, y = (i % cols) * 398, (i // cols) * 410
                sheet.paste(im.convert("RGB"), (x, y + 16))
                d.text((x + 4, y + 2), states[i], fill="white")
            sheet.save(out / f"sheet-{kind}.png")
    finally:
        subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], capture_output=True)
        sim.wait(timeout=10)


if __name__ == "__main__":
    main()
