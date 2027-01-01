"""Cuts the landing's venue photographs (ADR 0081) for the web. Nothing in the app's build runs it.

  pip install pillow
  for each NAME below: curl -o <folder>/<name>.jpg "https://images.unsplash.com/photo-<id>?w=2400&q=85&fm=jpg"
  python design/landing/build_photos.py <folder> apps/web/public/landing

Unsplash licence (docs/third-party.md). Every photo was looked at in full size: no readable brand, no face that
can be recognised. Look again before adding one. A new cut gets a new VERSION here and in story-art.ts.
"""

import sys
from pathlib import Path

from PIL import Image

VERSION = "v1"
WIDE, SMALL = 960, 640
# name: (id, quarter turns, middle of the cut across and down, share of the width, width by height)
PHOTOS = {
    "net": ("1692288720754-743fbd1f2155", 0, 0.5, 0.5, 1.0, 1.6),
    "volley": ("1479859546309-cd77fa21c8f6", 0, 0.5, 0.515, 0.98, 1.5),
    "bad": ("1775993167284-8e6a6e56ab69", 0, 0.5, 0.52, 1.0, 1.6),
    "top": ("1517747614396-d21a78b850e8", 1, 0.5, 0.5, 0.74, 1.5),
    "hoop": ("1624458271658-ca30da13d2e7", 0, 0.5, 0.5, 1.0, 1.5),
    "tennis": ("1567220720374-a67f33b2a6b9", 0, 0.5, 0.5, 0.94, 1.7),
    "hall": ("1641352848874-c96659e03144", 0, 0.5, 0.5, 1.0, 1.6),
    "clay": ("1620742820748-87c09249a72a", 1, 0.5, 0.5, 0.9, 1.6),
    "goal": ("1487466365202-1afdb86c764e", 0, 0.5, 0.55, 0.9, 1.6),
    "futsal": ("1521217078329-f8fc1becab68", 1, 0.5, 0.5, 0.64, 1.5),
    "green": ("1717869835053-bc3f150e105f", 1, 0.5, 0.5, 0.94, 1.7),
    "pickle": ("1778180883807-19962eda4d99", 0, 0.5, 0.425, 0.92, 1.5),
}
source, target = Path(sys.argv[1]), Path(sys.argv[2])

for name, (_, turns, x, y, share, shape) in PHOTOS.items():
    im = Image.open(source / f"{name}.jpg").convert("RGB").rotate(90 * turns, expand=True)
    w = im.width * share
    h = w / shape
    left = min(max(im.width * x - w / 2, 0), im.width - w)
    top = min(max(im.height * y - h / 2, 0), im.height - h)
    cut = im.crop((round(left), round(top), round(left + w), round(top + h)))
    for width, suffix in ((WIDE, ""), (SMALL, "-small")):
        path = target / f"photo-{name}{suffix}.{VERSION}.webp"
        cut.resize((width, round(width / shape)), Image.LANCZOS).save(path, quality=66, method=6)
        print(f"{path.name:30} {width}x{round(width / shape)} {path.stat().st_size // 1024} KB")
