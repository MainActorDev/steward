"""Re-baseline review (E2 step 2): for every darwin G5 shot git sees as modified, compare its pixels with HEAD's.
Pixel-identical files are restored (a PNG re-encode is not a change); the others are listed with the changed-pixel
share and the bounding box of the change, so each can be explained (Agents nav item, Version column) or raised.
Usage: python3 rebaseline-review.py > rebaseline.txt"""
import io, os, subprocess
from PIL import Image, ImageChops
root = subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip()
os.chdir(root)
d = 'console/web/e2e/__screenshots__/darwin/'
mod = [l[3:] for l in subprocess.check_output(['git', 'status', '--porcelain', d], text=True).splitlines() if l.startswith(' M')]
for p in sorted(mod):
    old = Image.open(io.BytesIO(subprocess.check_output(['git', 'show', f'HEAD:{p}']))).convert('RGB')
    new = Image.open(p).convert('RGB')
    name = os.path.basename(p)
    if old.size != new.size:
        print(f'{name}\tsize {old.size} -> {new.size}')
        continue
    box = ImageChops.difference(old, new).getbbox()
    if box is None:
        subprocess.check_call(['git', 'checkout', '--', p])
        continue
    diff = ImageChops.difference(old, new).convert('L').point(lambda v: 255 if v > 0 else 0)
    n = sum(1 for v in diff.get_flattened_data() if v)
    print(f'{name}\t{100 * n / (old.size[0] * old.size[1]):.2f}%\tbox {box}')
