"""Cuts the landing's pictures (ADR 0081) for the web. Nothing in the app's build runs it.

  pip install pillow
  python design/landing/build.py <folder with the prototype's img/> apps/web/public/landing

Every file carries VERSION in its name and is cached for a year: a new render gets a new version, here
and in apps/web/src/components/landing/art.ts. No two names differ only in case.
"""

import sys
from pathlib import Path

from PIL import Image

VERSION = "v1"
SPORTS = [
    "football",
    "badminton",
    "pickleball",
    "basketball",
    "tennis",
    "volleyball",
    "futsal",
    "table_tennis",
]
source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)


def read(name: str) -> Image.Image:
    return Image.open(source / f"{name}.webp")


def save(im: Image.Image, name: str, quality: int = 76) -> None:
    path = target / f"{name}.{VERSION}.webp"
    im.save(path, quality=quality, alpha_quality=80, method=6)
    print(f"{path.name:34} {im.width}x{im.height} {path.stat().st_size // 1024} KB")


def copy(name: str, to: str) -> None:
    (target / f"{to}.{VERSION}.webp").write_bytes((source / f"{name}.webp").read_bytes())


for short, form, shirts in (("d", "wide", (3, 4, 5)), ("ph", "tall", (4, 5, 6))):
    for light in ("lit", "dark"):
        copy(f"{short}-{light}", f"room-{form}-{light}")
        copy(f"{short}-city-{light}", f"city-{form}-{light}")
    for place, shirt in enumerate(shirts, 1):
        copy(f"{short}-s{shirt}", f"shirt-{form}-{place}")
# The dry-brush edges, used as masks.
# The light with a wide clear margin: wherever it falls, its picture then covers the whole scene, and a browser
# does not take it for the page's largest picture. `--field` in styles/landing is this margin.
spot = read("spot").convert("RGBA")
field = Image.new("RGBA", (round(spot.width * 2.105), round(spot.height * 2.105)), (0, 0, 0, 0))
field.paste(spot, ((field.width - spot.width) // 2, (field.height - spot.height) // 2))
save(field, "brush-spot")
copy("wipe", "brush-wipe")

for sport in SPORTS:
    name = sport.replace("_", "-")
    # One turn of the ball in 16 pictures, 4 by 4; the small one is for phones.
    turn = read(f"b-{sport}").convert("RGBA")
    save(turn, f"turn-{name}", 66)
    save(turn.resize((640, 640), Image.LANCZOS), f"turn-{name}-small", 66)
    first = turn.crop((0, 0, turn.width // 4, turn.height // 4))
    # Standing still: the answers to "which sport?" and the pins of the city.
    save(first.resize((192, 192), Image.LANCZOS), f"ball-{name}")
    copy(f"big-{sport}", f"close-{name}")
    for who in "mw":
        player = read(f"p-{sport}-{who}").convert("RGBA")
        copy(f"p-{sport}-{who}", f"player-{name}-{who}")
        size = (round(player.width * 0.6), round(player.height * 0.6))
        save(player.resize(size, Image.LANCZOS), f"player-{name}-{who}-small")
