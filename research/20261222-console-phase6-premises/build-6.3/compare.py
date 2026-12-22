"""Side-by-side compare sheets from the vision pairs: vision/<pair>.sketch.png | vision/<pair>.built.png →
vision/compare/<pair>.png (sketch left, built right, labelled). Usage: python3 compare.py"""
import os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, 'vision'); out = os.path.join(src, 'compare'); os.makedirs(out, exist_ok=True)
for f in sorted(os.listdir(src)):
    if not f.endswith('.sketch.png'): continue
    name = f[:-len('.sketch.png')]
    a = Image.open(os.path.join(src, f)).convert('RGB'); b = Image.open(os.path.join(src, name + '.built.png')).convert('RGB')
    h = max(a.height, b.height) + 28
    sheet = Image.new('RGB', (a.width + b.width + 16, h), (255, 255, 255))
    sheet.paste(a, (0, 28)); sheet.paste(b, (a.width + 16, 28))
    d = ImageDraw.Draw(sheet); d.text((6, 6), f'SKETCH {name}', fill=(200, 0, 0)); d.text((a.width + 22, 6), 'BUILT', fill=(200, 0, 0))
    sheet.save(os.path.join(out, name + '.png'))
    print(name, a.size, b.size)
