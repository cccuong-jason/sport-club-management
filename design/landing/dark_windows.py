"""No lit window behind the words of the night pitch and of the last call: takes the lights out of the part of the town that
the words can stand on. usage: python3 dark_windows.py <v1.webp> <out.webp> <share of the width>"""
import sys

import numpy as np
from PIL import Image, ImageFilter

src, out, share = sys.argv[1], sys.argv[2], float(sys.argv[3])
img = Image.open(src).convert("RGB")
a = np.asarray(img).astype(int)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
lit = (r > 120) & (g > 95) & (r - b > 45) & (r > g)  # the yellow of a window, and its soft edge; no lamp, no goal
lit[:, int(a.shape[1] * share):] = False
lit = np.asarray(Image.fromarray((lit * 255).astype("uint8")).filter(ImageFilter.MaxFilter(7))) > 0
# What is around a window, a row at a time: the wall goes on from its left.
fixed = a.copy()
for y, x in zip(*np.where(lit)):
    fixed[y, x] = fixed[y, x - 1] if x else a[y, np.argmax(~lit[y])]
Image.fromarray(fixed.astype("uint8")).save(out, quality=84, method=6)
print(out, int(lit.sum()))
