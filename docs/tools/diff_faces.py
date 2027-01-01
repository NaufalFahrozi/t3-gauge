#!/usr/bin/env python3
"""
Compare two folders of cycle_faces.py captures pixel by pixel: python docs/tools/diff_faces.py <old> <new>

Prints, per picture, how many pixels differ, the largest channel difference, and where.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

old, new = map(Path, sys.argv[1:3])
bad = 0
names = sorted(p.name for p in old.glob("*.png") if not p.name.startswith("sheet") and (new / p.name).exists())
for name in names:
    a, b = (np.asarray(Image.open(d / name).convert("RGB")).astype(int) for d in (old, new))
    d = np.abs(a - b).max(axis=2)
    if d.any():
        bad += 1
        ys, xs = np.nonzero(d)
        print(f"{name}: {len(xs)} px differ, max {d.max()}, x {xs.min()}-{xs.max()}, y {ys.min()}-{ys.max()}")
print(f"{len(names)} pictures, {bad} with a difference")
