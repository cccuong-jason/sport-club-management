# The landing's pictures (ADR 0081)

- `build.py` cuts the finished renders into `apps/web/public/landing`. Its docstring says how to run it.
- `blender/` holds the scenes the renders were made with (Blender 4, headless), kept as they were used. They read and write a
  scratch folder (`/tmp/v25`): change that path to run them again.
  - `balls2.py`, `bat1.py`, `bat16.py`: a ball, or the bat, in 16 turns. `big.py`, `big9.py`: one large picture of it.
  - `city2.py`: the city and its courts, lit and dark. `layer2.py`: the changing room and its shirts.
  - `fig.py`, `rig.py`, `cast.py`: the players. `lib.py`, `tf.py`: shared parts. The `.sh` files run them in a row.

A new render gets a new `VERSION` in `build.py` and in `apps/web/src/components/landing/art.ts`.
