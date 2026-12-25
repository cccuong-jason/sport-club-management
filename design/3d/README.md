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

The wide `hero` render is no longer on the site: heroes are flat drawn courts (ADR 0061). The script can
still make it.

## Publishing a new render

Export WebP at 720 and 400 wide (card), named `<sport>-card-<width>.v<N>.webp`. The files are served as
immutable, so never reuse a name: raise `VERSION` in `sport-art.ts` instead.

## Cut-outs and empty courts (v11)

Two variants of the scene, with the same camera, make the pieces of a match card:

- `scenecut.py` with `CUT=1` renders the ball alone on a transparent ground (`<sport>-ball-*`).
- `sceneplate.py` renders the court without the ball (`<sport>-court-*`).

`courtpiece.py` makes the football court for the picker card: detail only where the card shows it (100 KB to
15 KB). Run it again when the football render or its entry in `PIECES` changes.

Because the camera is the same, the ball lies on the card where it lay on the court
(`onCard` in `apps/web/src/lib/sport-art.ts`).
