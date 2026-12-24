# Sport renders

`scene.py` is the Blender scene behind every picture in `apps/web/public/sport` (visual system v9,
ADR 0059): one ball, one court, a hard late sun. Nothing in the build runs it.

```bash
# blender -b -P scene.py -- <sport> <format> <output> <samples> [scale] [frames]
blender -b -P design/3d/scene.py -- fb hero /tmp/sc-h-fb.png 256
```

- **sport:** `fb` football, `fs` futsal, `vb` volleyball, `bk` basketball, `bd` badminton,
  `pk` pickleball, `tn` tennis, `tt` table tennis, `all` every ball together.
- **format:** `hero` for the page hero (2480 x 1120), anything else for the upright card (920 x 1200).
- **scale** is the resolution factor. **frames** (hero only) renders the ball rolling in instead.
- The script selects a Metal GPU; change `compute_device_type` on another machine.

`ball.txt` is the ball's circle in the wide render: centre x, centre y and radius, as fractions of
the picture's width, height and width. `apps/web/src/lib/sport-art.ts` uses that circle (a little
tighter) to lay the ball over the giant kick-off time. Move the camera or the ball, and both change.

## Publishing a new render

Export WebP at 1984 and 1280 wide (hero) and 720 and 400 wide (card), named
`<sport>-<hero|card>-<width>.v<N>.webp`. The files are served as immutable, so never reuse a name:
raise `VERSION` in `sport-art.ts` instead.

`all-hero` has four more files, because it is the landing page's largest paint: AVIF at 1984 and 1440
wide (quality 55), and `all-hero-phone` in AVIF (quality 45) and WebP (72). The phone file is columns 678
to 1650 of the 1984, all that a screen up to 480px shows; `[data-crop]` in `sport-art.css` puts it back
in its place. If the camera or `.hero`'s phone width changes, cut it again.

## Cut-outs and empty courts (v11)

Two variants of the scene, with the same camera, make the pieces of a match card:

- `scenecut.py` with `CUT=1` renders the ball alone on a transparent ground (`<sport>-ball-*`).
- `sceneplate.py` renders the court without the ball (`<sport>-court-*`).

Because the camera is the same, the ball lies on the card where it lay on the court
(`onCard` in `apps/web/src/lib/sport-art.ts`).
