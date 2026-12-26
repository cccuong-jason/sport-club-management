"""The football court with detail only where the picker card shows it (ADR 0066).

Grass does not compress: the whole court is 100 KB, five times what the card needs. Outside the
piece (PIECES in apps/web/src/lib/sport-art.ts, with a margin) the picture is one flat colour, so
its size and every position on it stay the same.

    python3 design/3d/courtpiece.py <football-court-920.webp> <out.webp>
"""

import sys

from PIL import Image, ImageStat

# x, y, width of the piece at 460 wide; the card is 374 by 164.
X, Y, WIDTH = 172, 86, 250
MARGIN = 8

source = Image.open(sys.argv[1]).convert("RGB")
scale = source.width / 460
height = WIDTH * 164 / 374
box = tuple(
    round(v * scale)
    for v in (X - MARGIN, Y - MARGIN, X + WIDTH + MARGIN, Y + height + MARGIN)
)
piece = source.crop(box)
mean = tuple(round(v) for v in ImageStat.Stat(piece).mean)
out = Image.new("RGB", source.size, mean)
out.paste(piece, box)
out.save(sys.argv[2], "WEBP", quality=int(sys.argv[3]) if len(sys.argv) > 3 else 60, method=6)
