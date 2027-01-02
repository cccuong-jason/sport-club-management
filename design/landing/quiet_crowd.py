"""The banners of the crowd in the greens of the crowd itself: words stand in front of it, and bright panels behind them
looked like lit windows. usage: python3 quiet_crowd.py <v1.webp> <out.webp> <quality>"""
import sys

import numpy as np
from PIL import Image, ImageFilter

src, out, quality = sys.argv[1], sys.argv[2], int(sys.argv[3])
a = np.asarray(Image.open(src).convert("RGBA")).astype(float)
r, g, b = a[..., 0], a[..., 1], a[..., 2]
banner = (r > g * 1.05) & (r > b * 1.4) & (r > 60)
# The soft edge between a banner and what is behind it, too.
near = np.asarray(Image.fromarray((banner * 255).astype("uint8")).filter(ImageFilter.MaxFilter(5))) > 0
banner |= near & (r > g * 0.8)
light = np.where(r > 0, np.maximum(r, g) / 255, 0)[..., None]
yellow = (g > r * 0.5)[..., None]
green = np.where(yellow, np.array([38.0, 104.0, 62.0]), np.array([24.0, 78.0, 44.0])) * light
a[..., :3] = np.where(banner[..., None], green, a[..., :3])
Image.fromarray(a.round().astype("uint8")).save(out, quality=quality, method=6)
print(out, int(banner.sum()))
