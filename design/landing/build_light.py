"""The landing's light, shade and painted edges as pictures (ADR 0097), so that the browser filters and masks nothing
large while it scrolls. Reads what build.py and build_story.py made; nothing in the app's build runs it.

  pip install pillow numpy
  python design/landing/build_light.py <folder with the older files> apps/web/public/landing

The older files it reads and that the page no longer has (brush-spot, city-*-lit, crowd.v2, last-*.v1) are in the
history: git show e15536bc:apps/web/public/landing/<name>. It prints the boxes that art.ts needs.
"""

import colorsys
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

source, target = Path(sys.argv[1]), Path(sys.argv[2])


def read(name: str) -> Image.Image:
    return Image.open(source / f"{name}.webp").convert("RGBA")


def save(im: Image.Image, name: str, quality: int = 78, alpha: int = 90) -> None:
    path = target / f"{name}.webp"
    im.save(path, quality=quality, alpha_quality=alpha, method=6)
    print(f"{path.name:36} {im.width}x{im.height} {path.stat().st_size / 1024:.1f} KB")


def plain(im: Image.Image, name: str) -> None:
    """One colour stays exactly that colour: it meets the same one of the stylesheet."""
    path = target / f"{name}.webp"
    im.save(path, lossless=True, quality=100, method=6)
    print(f"{path.name:36} {im.width}x{im.height} {path.stat().st_size / 1024:.1f} KB")


def flat(colour, alpha: np.ndarray) -> Image.Image:
    """One colour behind an alpha of 0 to 255."""
    h, w = alpha.shape
    px = np.zeros((h, w, 4), "uint8")
    px[..., :3] = colour
    px[..., 3] = alpha.round().clip(0, 255)
    return Image.fromarray(px)


def colour(token: str) -> tuple[int, ...]:
    """A colour of the landing, out of the stylesheet."""
    tokens = (Path(__file__).parents[2] / "apps/web/src/styles/tokens.css").read_text()
    h, s, l = map(float, re.search(rf"--{token}: ([\d.]+) ([\d.]+)% ([\d.]+)%;", tokens).groups())
    return tuple(round(v * 255) for v in colorsys.hls_to_rgb(h / 360, l / 100, s / 100))


def darker(im: Image.Image, k: float) -> Image.Image:
    """What `filter: brightness(k)` draws."""
    a = np.asarray(im).astype(float)
    a[..., :3] *= k
    return Image.fromarray(a.round().astype("uint8"))


# ---- a lit court each, cut out of the lit city with the brushed light ------------------------------------------
# The same numbers as CITY in art.ts: the court's middle, its ball's radius and how far its light reaches.
COURTS = {
    "wide": {
        "football-1": (1251.6, 396, 63.1, 162.1),
        "badminton": (1633.3, 498.7, 50.9, 132.2),
        "basketball": (897.8, 609.1, 59.2, 152.4),
        "pickleball": (1352.1, 648.1, 61.1, 157.2),
        "tennis": (1880.9, 734.2, 62.2, 159.8),
        "volleyball": (968.9, 959, 76.8, 195.5),
        "football-2": (1651, 1065.5, 99.3, 248.5),
    },
    "tall": {
        "football-1": (277, 816.7, 48.7, 125.7),
        "badminton": (557.5, 939.3, 41.8, 108.7),
        "pickleball": (108, 1030.1, 44.2, 114.7),
        "tennis": (522.6, 1182.6, 48.2, 124.8),
        "basketball": (113.8, 1303.3, 54.2, 139.4),
        "volleyball": (572.3, 1498.5, 56.7, 145.7),
    },
}
field = read("brush-spot.v1").getchannel("A")
# The light itself is the middle of its picture (build.py).
side = round(field.width / 2.105)
edge = (field.width - side) // 2
spot = field.crop((edge, edge, edge + side, edge + side))
for form, courts in COURTS.items():
    lit = read(f"city-{form}-lit.v1").convert("RGB")
    for name, (x, y, r, reach) in courts.items():
        reach *= 1.6
        y -= r * 0.9
        w, h = round(reach * 2.6), round(reach * 2.2)
        light = Image.new("L", lit.size, 0)
        light.paste(spot.resize((w, h), Image.LANCZOS), (round(x - w / 2), round(y - h / 2)))
        box = light.point(lambda v: 255 if v > 3 else 0).getbbox()
        cut = lit.convert("RGBA")
        cut.putalpha(light)
        save(cut.crop(box), f"court-{form}-{name}.v1", 76, 80)
        print(f"    lit: [{box[0]}, {box[1]}, {box[2] - box[0]}, {box[3] - box[1]}],")

# ---- the changing room: dark, with a hole where the lamp shines -------------------------------------------------
# The dark room is the lit one under this colour at this strength: a mean difference of 2 of 255.
STRENGTH = 0.343
hole = np.asarray(spot.resize((800, 800), Image.LANCZOS)).astype(float) / 255
plain(flat((0, 12, 7), 255 * STRENGTH * (1 - hole)), "room-shade.v1")
for form in ("wide", "tall"):
    for place in (1, 2, 3):
        shirt = np.asarray(read(f"shirt-{form}-{place}.v1").getchannel("A")).astype(float)
        save(flat((0, 0, 0), shirt), f"shade-shirt-{form}-{place}.v1", 50, 60)
# A ball's shade is a disc; these two are not round.
for sport in ("badminton", "table-tennis"):
    sheet = np.asarray(read(f"turn-{sport}-small.v1").getchannel("A")).astype(float)
    save(flat((0, 0, 0), sheet), f"shade-{sport}.v1", 50, 60)

# ---- the colour behind the city's words ---------------------------------------------------------------------------
wipe = read("brush-wipe.v1").getchannel("A").resize((700, 500), Image.LANCZOS)
plain(flat(colour("flat-pitch"), np.asarray(wipe).astype(float)), "city-veil.v1")

# ---- the stands and the people further away, as dark as they stand there ------------------------------------------
for name, k in (("far", 0.36), ("team", 0.62), ("last", 0.74)):
    for size in ("", "-small"):
        save(darker(read(f"crowd{size}.v2"), k), f"crowd-{name}{size}.v1", 70, 80)
for name, k in (("wave", 0.5), ("dive", 0.5), ("dash", 0.78), ("lunge", 0.78)):
    for size in ("", "-small"):
        save(darker(read(f"last-{name}{size}.v1"), k), f"last-{name}{size}.v2", 78, 80)

# ---- painted edges of what moves, in their own colours (styles/tokens.css) -----------------------------------------
brush = read("brush-edge.v1").getchannel("A").resize((1734, 100), Image.LANCZOS)
for name, token in (
    ("pitch", "flat-pitch"),
    ("blue", "flat-blue"),
    ("sun", "flat-sun"),
    ("tomato", "flat-tomato"),
    ("teal", "wall-tennis"),
    ("sand", "flat-sand-shade"),
    ("shade", "flat-shade"),
):
    plain(flat(colour(token), np.asarray(brush).astype(float)), f"edge-{name}.v1")
