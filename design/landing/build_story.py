"""Cuts the pictures of the landing's later sections (ADR 0081) for the web. Nothing in the app's build runs it.

  pip install pillow
  python design/landing/build_story.py <folder with the prototype's img/> apps/web/public/landing

Like build.py: every name carries VERSION, and a new render gets a new version here and in art.ts.
"""

import sys
from pathlib import Path

from PIL import Image

VERSION = "v1"
SPORTS = "football badminton pickleball basketball tennis volleyball futsal table_tennis".split()
source, target = Path(sys.argv[1]), Path(sys.argv[2])


def read(name: str) -> Image.Image:
    return Image.open(source / f"{name}.webp").convert("RGBA")


def save(im: Image.Image, name: str, quality: int = 76) -> None:
    path = target / f"{name}.{VERSION}.webp"
    im.save(path, quality=quality, alpha_quality=80, method=6)
    print(f"{path.name:34} {im.width}x{im.height} {path.stat().st_size // 1024} KB")


def copy(name: str, to: str) -> None:
    (target / f"{to}.{VERSION}.webp").write_bytes((source / f"{name}.webp").read_bytes())


def wide(im: Image.Image, width: int) -> Image.Image:
    return im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)


# The places.
copy("d-pitch", "pitch-wide")
copy("d-night", "night-wide")
copy("ph-night", "night-tall")
# Two more lights hang in its upper corners, where a tablet has the heading: plain sky there.
tall = read("ph-pitch")
tall.paste(tall.getpixel((468, 10)), (0, 0, tall.width, 420))
save(tall, "pitch-tall", 84)
copy("side", "sideline")
copy("gym", "gym")
copy("edge", "brush-edge")
crowd = read("crowd")
copy("crowd", "crowd")
save(wide(crowd, 900), "crowd-small", 70)
for sport in SPORTS:
    name = sport.replace("_", "-")
    copy(f"c-{sport}", f"place-{name}")
    save(wide(read(f"c-{sport}"), 480), f"place-{name}-small")

# The team photo with its gap. Who fills it is cut to their own box (STORY in art.ts says where it stands).
team = read("team")
copy("team", "team")
save(wide(team, 860), "team-small", 74)
for who in "mw":
    you = read(f"you-{who}")
    box = you.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    print(f"you-{who} stands at {box} of {you.size}")
    save(you.crop(box), f"you-{who}", 80)
    copy(f"bust-{who}", f"card-{who}")
save(wide(read("tee"), 520), "waiting-shirt", 84)
for i in range(4):
    save(wide(read(f"mate-{i}"), 276), f"mate-{i + 1}", 80)

# The things in the features' panels, and the people of the last call.
for name, to in (
    ("o_go", "kit-find"),
    ("o_make", "kit-create"),
    ("o_all", "kit-calendar"),
    ("o_team", "kit-team"),
    ("dash", "last-dash"),
    ("wheel", "last-wheel"),
    ("leap", "last-leap"),
    ("dive", "last-dive"),
    ("lunge", "last-lunge"),
    ("noTeam", "last-wave"),
):
    im = read(f"a-{name}")
    save(im, to, 78)
    save(wide(im, round(im.width * 0.55)), f"{to}-small", 76)
