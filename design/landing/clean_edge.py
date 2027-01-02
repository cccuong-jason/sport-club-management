"""One painted edge without loose strokes (ADR 0091), for where things stand close behind it. It repeats.
usage: python3 clean_edge.py <out.webp>"""
import sys

import numpy as np
from PIL import Image

W, H = 2600, 150
rng = np.random.default_rng(11)
x = np.arange(W) / W * 2 * np.pi
line = sum(a * np.sin(n * x + p) for n, a, p in zip((2, 5, 9, 14), (16, 9, 6, 3), rng.uniform(0, 6.28, 4)))


def rough(step, size):
    """Small steps of a dry brush, a little rounded."""
    r = np.repeat(rng.normal(0, size, W // step + 1), step)[:W]
    k = max(3, step // 3 * 2 + 1)
    return np.convolve(np.pad(r, k // 2, mode="wrap"), np.ones(k) / k, "valid")


line = 62 + line + rough(90, 4.5) + rough(26, 1.6)
alpha = np.clip(np.arange(H)[:, None] - line + 0.5, 0, 1) * 255
out = Image.new("RGBA", (W, H))
out.putalpha(Image.fromarray(alpha.astype("uint8")))
out.save(sys.argv[1], lossless=True, method=6)
