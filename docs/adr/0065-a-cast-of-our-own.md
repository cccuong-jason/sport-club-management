# 0065. A cast of our own: people, things, scenes and icons

- Status: Proposed (owner approved the drawings, 25 Dec 2026)
- Date: 2026-12-25
- Amended by: 0066 (no person stands for a level)
- Builds on: ADR 0061 (the invisible player), 0062 (Home), 0063 (the landing), 0064 (the first questions)

## Context

The empty kit stood everywhere: for a free place, an empty list, a wrong address, a team, a loading page. It said
"a place is free" where none was. The icons came from two libraries that did not look like each other or like us.

## Decision

### Who stands where

- **The "?" kit means one thing: a place that is still free.** It stands on a game page while a place is free, on
  Home while the viewer's own place is open, on the landing's map and in the first questions. Its moment of the
  sport's action follows the game's id, so two games do not look alike.
- **Nobody drawn stands on a game.** They could be taken for somebody who plays. When the viewer is in, their own
  figure stands there; when the game is full or called off, a thing does (a goal, a hoop, rackets, a packed bag),
  with rain on a game that is called off.
- **Everything else is somebody of a cast of fifteen**, doing something: a scene for each empty list, the wrong
  address, an error, the location sheet and an empty bell; people for the landing, a team's hero, sign-in, opening a
  game and the two ways to a team. Nobody is twice on a screen.
- **Nobody wears a real star's shirt**: no famous number (8, 10, 23, 24), and no purple with gold (26 Dec 2026).
- The landing's four levels are four people doing four things (lacing up, waving, a soft shot, a smash). What they do
  is the level. No build, age or disability stands for "beginner" or "strong".
- A loading page is a ball that rolls: CSS only, so it moves before any script is there.

### The viewer's own figure

- A player may choose one of twelve figures (roles such as the referee are left out), or keep the neutral one. It is
  offered beside the name in the first questions, without a step of its own, and on `/profile/figure` at any time.
- **Nothing is preselected or guessed**, from a name, a photo or anything else.
- The account keeps a number (`player_preferences.figure`, migration 0066, additive), owner-only like the other
  preferences. A number never changes its figure. It shows on the player's own pages only, never to others.
- A choice is named by its shirt and what is in its hand ("Figure 3, blue shirt, racket"), never by a body or an
  origin.

### Icons and textures

- One set of icons, drawn for the app (`components/icons`), instead of lucide and Material Symbols. What the
  interface itself needs (arrows, plus, check, close) is plain. Both old sets and their licence files are gone.
- Three textures: turf, a hall's boards and rain, only on the courts of heroes, on the side of the figure and fading
  out before the words. Never on cards or forms.

### How it is built

- `components/art`: a person and a pose give shapes; an act is a function of seconds; a scene puts acts and things
  together. The server prints one moment as SVG (`Art`), so a picture is there with the first paint and is the same on
  the client, which never draws it again.
- `ArtWake` loads the one act a page shows, once it is on screen and the browser is idle, and moves it. It stops by
  itself, and never starts under reduced motion. Only what the app shows moving is in `load.ts`.
- `LazyArt` is for client screens that seldom show a picture. Offline it stays away; the words are enough.
- `/gallery/art` shows everything drawn, where `COMPONENT_GALLERY=true`.

## Consequences

- `/games` has 0.3 KB of its script budget left: its empty list is a still picture.
- A new place for a picture needs a line in `load.ts` if it should move; a new icon needs its outline in `icons.ts`.
- With a chosen figure, joining a game shows that figure at once, without the moment the kit is filled.
- There is no page of its own for being offline; the drawing for it waits in the gallery, as do those for a won or
  lost match, a request and an opening.
