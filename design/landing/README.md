# The landing's pictures (ADR 0081)

- `build.py` cuts the finished renders into `apps/web/public/landing`. Its docstring says how to run it.
- `build_story.py` does the same for the sections after the city.
- `build_handoff.mjs` cuts the strips of poses of the comparison (ADR 0084).
- `build_layers.py` lifts the pitch and the bench off `sideline.webp` (ADR 0092).
- `build_photos.py` cuts the venue photographs; their licence is in `docs/third-party.md`.
- The phone screens are the app itself: `apps/web/e2e/landing-screens.ts` takes them from a seeded build.
- `dark_windows.py` puts out the lit windows behind the words of the night pitch; `clean_edge.py` makes the painted edge without loose strokes
  (ADR 0091). `quiet_crowd.py` turns the crowd's bright banners green; run it on what `build_story.py` wrote.
- `build_light.py` makes what light and shade need instead of filters: lit courts, shades, darkened people, painted edges (ADR 0097).
- `blender/` holds the scenes the renders were made with (Blender 4, headless), kept as they were used. They read and write a
  scratch folder (`/tmp/v25`): change that path to run them again.
  - `balls2.py`, `bat1.py`, `bat16.py`: a ball, or the bat, in 16 turns. `big.py`, `big9.py`: one large picture of it.
  - `city2.py`: the city and its courts, lit and dark. `layer2.py`: the changing room and its shirts.
  - `art.py`: the team, the people of the last call and the things in the features' panels. `bg.py`: the pitches,
    the courts behind the panels, the sideline and the hall.
  - `strengths.py`: the six strengths of a football player (ADR 0092). It needs no scratch folder and runs on Blender 4.2 and 5.
  - `fig.py`, `rig.py`, `cast.py`: the players. `lib.py`, `tf.py`: shared parts. The `.sh` files run them in a row.

A new render gets a new `VERSION` in its script and in `apps/web/src/components/landing/art.ts` or `story-art.ts`.
