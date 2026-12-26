"""Builds apps/web/src/styles/fonts/*.woff2 (DESIGN.md section 3). Nothing in the app's build runs it.

  pip install fonttools brotli
  python design/fonts/build.py <folder with the TTF files> apps/web/src/styles/fonts

The TTF files are Nunito[wght].ttf and BeVietnamPro-{Regular,Medium,SemiBold,Bold}.ttf from
https://github.com/google/fonts (ofl/nunito, ofl/bevietnampro). Each weight becomes two files:
Latin with Vietnamese, and `-ext` with the other Latin letters. `fonts.css` declares the same
ranges. The files are cached for a year: a new build gets a new VERSION, here and in fonts.css.
"""

import sys
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

VERSION = "v1"


def codes(ranges: str) -> set[int]:
    out: set[int] = set()
    for part in ranges.split(","):
        first, _, last = part.strip().removeprefix("U+").partition("-")
        out |= set(range(int(first, 16), int(last or first, 16) + 1))
    return out


MAIN = codes(
    "U+0000-00FF, U+0102-0103, U+0110-0111, U+0128-0129, U+0131, U+0152-0153, U+0168-0169,"
    "U+01A0-01A1, U+01AF-01B0, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0300-0301, U+0303-0304,"
    "U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+2000-206F, U+20AB, U+20AC, U+2122, U+2191,"
    "U+2193, U+2212, U+2215, U+FEFF, U+FFFD"
)
EXT = (
    codes(
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF,"
        "U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF"
    )
    - MAIN
)

FACES = {
    "nunito-800-900": "Nunito[wght].ttf",
    "be-vietnam-pro-400": "BeVietnamPro-Regular.ttf",
    "be-vietnam-pro-500": "BeVietnamPro-Medium.ttf",
    "be-vietnam-pro-600": "BeVietnamPro-SemiBold.ttf",
    "be-vietnam-pro-700": "BeVietnamPro-Bold.ttf",
}


def cut(source: Path, letters: set[int], target: Path) -> None:
    font = TTFont(source)
    if "fvar" in font:
        # Only the two weights the design uses. Saved and read again: the subsetter needs whole tables.
        instancer.instantiateVariableFont(font, {"wght": (800, 900)}, inplace=True)
        buffer = BytesIO()
        font.save(buffer)
        buffer.seek(0)
        font = TTFont(buffer)
    options = subset.Options()
    options.hinting = False  # as Google Fonts serves them
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=letters)
    cutter.subset(font)
    font.flavor = "woff2"
    font.save(target)
    print(target.name, target.stat().st_size)


source, target = Path(sys.argv[1]), Path(sys.argv[2])
for name, ttf in FACES.items():
    cut(source / ttf, MAIN, target / f"{name}.{VERSION}.woff2")
    cut(source / ttf, EXT, target / f"{name}-ext.{VERSION}.woff2")
