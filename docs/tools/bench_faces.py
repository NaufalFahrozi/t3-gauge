#!/usr/bin/env python3
"""
Draw-time benchmark of the watch faces (Windows only), identical for any commit, so two versions can be compared.

  python docs/tools/bench_faces.py [caliber|halo] <commit or "."> [<commit or "."> ...]      (".:plate" = with that design variant, see Look.mc)

Every version is built with the same sample data and the compiler flags of watch/build.mjs, and runs in the simulator. The versions
take turns (PASSES passes); per step the median of the pass averages is printed, with the lowest and highest:
  full     one frame drawn from scratch
  frame    one ordinary frame with nothing changed (Caliber draws 20 per second while awake, Halo one per second)
  wake     the slowest single frame after a sleep in which the minute and one quota number changed
  wake-all the same, after a sleep in which everything changed (both quotas, battery, heart rate, hands on other spots)
  total    all frames of that last wake together
  aod      one always-on frame
Simulator milliseconds are only comparable with other simulator runs, not with the watch.
"""
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_sim as cs  # noqa: E402

ROUNDS = 20
WAKE_FRAMES = 5
REPS = (2, 25, 0, 0, 0, 0, 2)  # per callback; more trips the watchdog
PASSES = int(os.environ.get("PASSES", "3"))
PASS_SEC = 15
STEPS = ("full", "frame", "wake", "wake-all", "total", "aod")
BENCH = """
    var _bn as Number = 0;
    var _bs as Array<Number> = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    function onUpdate(dc as Graphics.Dc) as Void {
        // One step per callback, otherwise the watchdog kills the face: 0 full, 1 frame, 2 settle, 3 wake, 4 settle, 5 wake-all, 6 aod.
        if (_bn < 7 * ROUNDS) {
            var k = _bn % 7;
            _awake = k < 6;
            if (k == 3 || k == 5) {
                // The frames a real wake would show. The simulator clock ticks in ~16 ms, so the mean per frame position over all
                // rounds is used, never the maximum of single readings.
                Sample.set(k == 3 ? 2 : 0);
                WAKE
                for (var r = 0; r < FRAMES; r++) {
                    var t0 = System.getTimer();
                    draw1(dc);
                    var at = (k == 3 ? 3 : 3 + FRAMES) + r;
                    _bs[at] = _bs[at] + System.getTimer() - t0;
                }
            } else {
                Sample.set(k == 4 ? 1 : 0);
                SETTLE
                draw1(dc);
                var t = System.getTimer();
                for (var r = 0; r < [REPS][k]; r++) {
                    FRESH
                    draw1(dc);
                }
                var at = k == 6 ? 2 : (k < 2 ? k : 19);
                _bs[at] = _bs[at] + System.getTimer() - t;
            }
            _awake = true;
            _bn++;
            if (_bn == 7 * ROUNDS) {
                var s = "BENCH " + System.getSystemStats().usedMemory;
                for (var i = 0; i < 3 + 2 * FRAMES; i++) { s += " " + _bs[i]; }
                System.println(s);
            }
            WatchUi.requestUpdate();
            return;
        }
        draw1(dc);
    }

    function draw1(dc as Graphics.Dc) as Void {
"""


def build(rev: str, kind: str, sdk: Path, key: str) -> Path:
    rev0, _, look = rev.partition(":")
    os.environ["LOOK"] = look
    face = cs.face_tree(rev0, kind, cs.TEMP_ROOT / "variants" / f"bench_{kind}")
    now = int(time.time())
    pay = lambda a, b: f'"3|{now}|0|CLAU|{now}|{a}|{now + 8040}|78|{now + 277200}|1|GEMI|{now}|{b}|{now + 16200}|75|{now + 518400}"'  # noqa: E731
    # Rows: start, everything different, one number and the minute different.
    (face / "source-sample" / "Sample.mc").write_text(
        "import Toybox.Lang;\n\nmodule Sample {\n"
        f"    const ROWS = [[{pay(42, 12)}, 62, 78, 1009], [{pay(75, 93)}, 96, 64, 1146], [{pay(43, 12)}, 62, 78, 1010]];\n"
        "    var PAYLOAD as String = \"\";\n    var HR as Number = 62;\n    var BATT as Number = 78;\n    var CLOCK as Number = 1009;\n"
        "    const SEC = 36;\n    const FORCE = true;\n"
        "    function set(i as Number) as Void {\n        var r = ROWS[i] as Array;\n        PAYLOAD = r[0] as String;\n"
        "        HR = r[1] as Number;\n        BATT = r[2] as Number;\n        CLOCK = r[3] as Number;\n    }\n}\n", encoding="utf-8")
    view = face / "source" / cs.FACES[kind][3]
    txt = view.read_text(encoding="utf-8")
    head = "    function onUpdate(dc as Graphics.Dc) as Void {\n"
    assert txt.count(head) == 1
    cal = kind == "caliber"
    bench = BENCH
    halo_buf = not cal and "_buf" in txt  # v1.0.1 Halo draws everything every time
    for a, b in (("FRESH", 'if (k == 0) { _key = ""; _tick = null; }' if cal else "if (k == 0) { _min = -1; }" if halo_buf else ""),
                 # A running sweep timer (never started here) is what onExitSleep leaves behind.
                 ("WAKE", "_timer = new Timer.Timer(); _tick = null;" if cal else ""),
                 ("SETTLE", "_timer = null; _tick = null;" if cal else ""),
                 ("ROUNDS", str(ROUNDS)), ("REPS", ", ".join(map(str, REPS))), ("FRAMES", str(WAKE_FRAMES))):
        bench = bench.replace(a, b)
    view.write_text(txt.replace(head, bench.lstrip("\n")), encoding="utf-8")
    prg = cs.TEMP_ROOT / "bin" / f"bench_{kind}_{re.sub(r'[^0-9a-zA-Z]', '_', rev)}.prg"
    cs.build_variant(sdk, key, face, prg)
    return prg


def main() -> None:
    args = sys.argv[1:]
    kinds = [args.pop(0)] if args and args[0] in cs.FACES else list(cs.FACES)
    sdk, key = cs.read_sdk(), cs.read_dev_key()
    jobs = [(rev, kind, build(rev, kind, sdk, key)) for kind in kinds for rev in args or ["."]]
    subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], capture_output=True)
    sim = subprocess.Popen([str(sdk / "bin" / "simulator.exe")])
    try:
        while not cs.find_simulator_hwnd():
            time.sleep(0.3)
        time.sleep(1.5)
        res = {}
        for rev, kind, prg in jobs * PASSES:
            run = subprocess.Popen(["cmd.exe", "/d", "/c", str(sdk / "bin" / "monkeydo.bat"), str(prg), "fr165"],
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            # A background event of another app in the simulator can break monkeydo without closing its output: give up on that pass.
            watch = threading.Timer(PASS_SEC, lambda: subprocess.run(["taskkill", "/PID", str(run.pid), "/T", "/F"], capture_output=True))
            watch.start()
            for line in run.stdout:
                if line.startswith("BENCH"):
                    v = list(map(int, line.split()[1:]))
                    w, wa = v[4:4 + WAKE_FRAMES], v[4 + WAKE_FRAMES:]
                    res.setdefault((kind, rev), []).append([v[1] / (ROUNDS * REPS[0]), v[2] / (ROUNDS * REPS[1]), max(w) / ROUNDS, max(wa) / ROUNDS,
                                                            sum(wa) / ROUNDS, v[3] / (ROUNDS * REPS[6]), v[0] / 1024])
                    break
                if "rror" in line or "crash" in line:
                    print("  sim:", line.strip())
            watch.cancel()
        for (kind, rev), rows in res.items():
            cells = [f"{n} {sorted(c)[len(c) // 2]:.1f} ({min(c):.1f}-{max(c):.1f})" for n, c in zip(STEPS, zip(*rows))]
            print(f"{kind:8} {rev:8} " + "  ".join(cells) + f"  heap {rows[-1][6]:.1f} KB  ({len(rows)} passes)")
    finally:
        subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], capture_output=True)
        sim.wait(timeout=10)


if __name__ == "__main__":
    main()
