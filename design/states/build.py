"""Cuts the pictures of the empty states (ADR 0083) for the web. Nothing in the app's build runs it.

  pip install pillow
  python design/states/build.py <folder of the renders> apps/web/public/states

A new render gets a new VERSION here and in apps/web/src/components/layout/EmptyState.tsx.
"""

import shutil
import sys
from pathlib import Path

from PIL import Image

VERSION = "v1"
SMALL = 320
# the state: its render
NAMES = {
    "games": "t_bench",
    "search": "t_search",
    "place": "t_place",
    "day": "t_day",
    "teams": "noTeam",
    "card": "t_team",
    "fund": "t_fund",
    "votes": "t_win",
    "news": "t_news",
    "offline": "t_offline",
    "rain": "t_rain",
    "lost": "t_lost",
}
source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)

for name, render in NAMES.items():
    path = source / f"{render}.webp"
    large = target / f"{name}.{VERSION}.webp"
    # Already at its size and packed: packing it again would only cost quality.
    shutil.copyfile(path, large)
    im = Image.open(path).convert("RGBA")
    w = round(SMALL * im.width / max(im.size))
    small = target / f"{name}-small.{VERSION}.webp"
    im.resize((w, round(w * im.height / im.width)), Image.LANCZOS).save(small, quality=80, method=6)
    print(f'{name:8} {im.width}x{im.height} {large.stat().st_size // 1024} KB, small {w} {small.stat().st_size // 1024} KB')
