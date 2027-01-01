#!/usr/bin/env python3
"""
Draw-time benchmark of the watch faces (Windows only), identical for any commit, so two versions can be compared.

  python docs/tools/bench_faces.py <commit or "."> [<commit or "."> ...]

Every face is built with the same sample payload and runs in the simulator. The versions take turns (3 passes); per step the median of the pass averages is
printed, with the lowest and highest:
  full   everything from scratch (Caliber: dial buffer redrawn)
  tick   one ordinary frame with nothing changed (Caliber: 20 per second while awake)
  aod    one always-on frame
Simulator milliseconds are only comparable with other simulator runs, not with the watch.
"""
import io
import re
import shutil
import subprocess
import sys
import tarfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_sim as cs  # noqa: E402

ROUNDS = 12
REPS = (3, 15, 4)  # full, tick, aod per callback; more trips the watchdog
PASSES = 3
BENCH = """
    var _bn as Number = 0;
    var _bs as Array<Number> = [0, 0, 0];

    function onUpdate(dc as Graphics.Dc) as Void {
        // One step per callback, otherwise the watchdog kills the face.
        if (_bn < 3 * ROUNDS) {
            var k = _bn % 3;
            _awake = k < 2;
            if (k > 0) { draw1(dc); }
            var t = System.getTimer();
            for (var r = 0; r < [REPS][k]; r++) {
                FRESH
                draw1(dc);
            }
            _bs[k] = _bs[k] + System.getTimer() - t;
            _awake = true;
            _bn++;
            if (_bn == 3 * ROUNDS) {
                var st = System.getSystemStats();
                System.println("BENCH " + _bs[0] + " " + _bs[1] + " " + _bs[2] + " " + st.usedMemory + " " + st.totalMemory);
            }
            WatchUi.requestUpdate();
            return;
        }
        draw1(dc);
    }

    function draw1(dc as Graphics.Dc) as Void {
"""


def build(rev: str, kind: str, sdk: Path, key: str) -> Path:
    _, folder, _, view_file, _ = cs.FACES[kind]
    vdir = cs.TEMP_ROOT / "variants" / f"bench_{kind}"
    shutil.rmtree(vdir, ignore_errors=True)
    vdir.mkdir(parents=True)
    parts = [folder, "face-shared", "shared"]
    if rev == ".":
        for p in parts:
            shutil.copytree(cs.REPO / p, vdir / p)
    else:
        tar = subprocess.run(["git", "archive", rev, *parts], cwd=cs.REPO, capture_output=True, check=True).stdout
        tarfile.open(fileobj=io.BytesIO(tar)).extractall(vdir, filter="data")
    now = int(time.time())
    (vdir / "sample").mkdir()
    (vdir / "sample" / "Sample.mc").write_text(
        "import Toybox.Lang;\n\nmodule Sample {\n"
        f'    const PAYLOAD = "3|{now}|0|CLAU|{now}|42|{now + 8040}|78|{now + 277200}|1|GEMI|{now}|12|{now + 16200}|75|{now + 518400}";\n'
        "    const HR = 62;\n    const BATT = 78;\n    const CLOCK = 1009;\n    const SEC = 36;\n    const FORCE = true;\n}\n", encoding="utf-8")
    view = vdir / folder / "source" / view_file
    txt = view.read_text(encoding="utf-8")
    head = "    function onUpdate(dc as Graphics.Dc) as Void {\n"
    assert txt.count(head) == 1
    fresh = 'if (k == 0) { _key = ""; _tick = null; }' if kind == "caliber" else ""
    view.write_text(txt.replace(head, BENCH.replace("FRESH", fresh).replace("ROUNDS", str(ROUNDS)).replace("REPS", ", ".join(map(str, REPS))).lstrip("\n")), encoding="utf-8")
    shutil.copy2(vdir / folder / "manifest.xml", vdir)
    (vdir / "monkey.jungle").write_text(f"project.manifest = manifest.xml\nbase.sourcePath = {folder}/source;sample;face-shared;shared\n"
                                        f"base.resourcePath = {folder}/resources\n", encoding="utf-8")
    prg = cs.TEMP_ROOT / "bin" / f"bench_{kind}_{re.sub(r'[^0-9a-zA-Z]', '_', rev)}.prg"
    cs.build_variant(sdk, key, vdir, prg)
    return prg


def main() -> None:
    sdk, key = cs.read_sdk(), cs.read_dev_key()
    jobs = [(rev, kind, build(rev, kind, sdk, key)) for kind in cs.FACES for rev in sys.argv[1:] or ["."]]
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
            for line in run.stdout:
                if line.startswith("BENCH"):
                    v = list(map(int, line.split()[1:]))
                    res.setdefault((kind, rev), []).append([v[k] / (ROUNDS * REPS[k]) for k in range(3)] + [v[3] / 1024])
                    break
                if "rror" in line or "crash" in line:
                    print("  sim:", line.strip())
        for (kind, rev), rows in res.items():
            cells = [f"{n} {sorted(c)[len(c) // 2]:5.1f} ms ({min(c):.1f}-{max(c):.1f})" for n, c in zip(("full", "tick", "aod"), zip(*rows))]
            print(f"{kind:8} {rev:8} " + "  ".join(cells) + f"  heap {rows[-1][3]:.1f} KB  ({len(rows)} passes)")
    finally:
        subprocess.run(["taskkill", "/IM", "simulator.exe", "/F"], capture_output=True)
        sim.wait(timeout=10)


if __name__ == "__main__":
    main()
