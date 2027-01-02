"""The sideline in three layers (ADR 0092): what is far, the pitch, and the bench with the balls. One picture was drawn;
every row of its ground has one colour, so what stands on it can be lifted off. Usage: build_layers.py <public/landing>"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).parent
out = sys.argv[1]
a = np.asarray(Image.open(HERE / "sideline.webp").convert("RGB")).astype(int)
PITCH = 818  # the first row of the grass
ground = np.repeat(np.median(a[:, 40:700], axis=1).round().astype(int)[:, None], a.shape[1], axis=1)
far = a.copy()
far[700:] = ground[700:]
pitch = np.dstack([ground, np.where(np.arange(len(a)) >= PITCH, 255, 0)[:, None].repeat(a.shape[1], 1)])
off = np.abs(a - ground).max(axis=2)
alpha = np.clip((off - 6) * 24, 0, 255)
alpha[:700] = 0
alpha[:, :740] = 0
bench = np.dstack([a, alpha])
for name, px in (("far", far), ("pitch", pitch), ("bench", bench)):
    im = Image.fromarray(px.astype("uint8"))
    im.save(f"{out}/sideline-{name}.v1.webp", quality=82, method=6)
