"""Pixel diff for "earlier phases unchanged" (no ?v9).
Usage: python3 tools/pixel-diff.py <sketches/console> [<other dir>]
One dir: compares shots/reach/raw/baseline-<name>.png with the committed shots/<name>.png.
Two dirs: compares the baselines of the first with the baselines of the second (e.g. the same shots re-taken from the
variant-a.html of the commit before phase 9), which isolates this phase's change from older strip drift."""
import sys, os
from PIL import Image, ImageChops
d = sys.argv[1]; other = sys.argv[2] if len(sys.argv) > 2 else None
raw = os.path.join(d, 'shots', 'reach', 'raw'); bad = 0
for f in sorted(os.listdir(raw)):
    if not f.startswith('baseline-'):
        continue
    name = f[len('baseline-'):]
    ref = os.path.join(other, 'shots', 'reach', 'raw', f) if other else os.path.join(d, 'shots', name)
    a = Image.open(ref).convert('RGB'); b = Image.open(os.path.join(raw, f)).convert('RGB')
    if a.size != b.size:
        print(f'{name}: SIZE differs {a.size} vs {b.size}'); bad += 1; continue
    diff = ImageChops.difference(a, b).convert('L'); box = diff.getbbox()
    n = sum(diff.histogram()[1:]) if box else 0
    print(f'{name}: {a.size[0]}x{a.size[1]}, {n} differing pixels, bbox {box}')
    bad += 1 if n else 0
print('identical' if not bad else f'{bad} differ')
sys.exit(1 if bad else 0)
