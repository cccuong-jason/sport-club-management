# 0097. Hoang Sa and Truong Sa on every map

- Status: Proposed (waits for the owner's look)
- Date: 2027-01-03
- Amends: ADR 0055 (the base map's labels and borders), 0067 (Da Nang's outline), 0077 (the plain map of wards)

## Context

The Games map labelled Hoang Sa with the names of Chinese administrative units, because the base map's tiles carry them and the
Vietnamese style took `name` as it came. In the tiles of 27 Dec 2026, zoom 0 to 8, 27 features inside the two archipelagos have a
label and about twenty ridges around them a Chinese name; two lines that are neither marked as disputed nor as maritime run there.

## Decision

- **By place, not by a list of names.** `lib/islands.ts` holds one box for each archipelago. Every layer of the base map that writes a name
  has a filter that keeps it out of them, so a name added to the data tomorrow does not show either. The boxes are wider than the crawler's
  (`vietnam-boundary.json`, unchanged: it decides what is crawled) and touch neither the mainland nor another island; a test holds both.
- **Our own names**, in Vietnamese and English, each with "(Viet Nam)", and the sea's. They are in code, as escapes, so that no map can be built without
  them. Up to zoom 8 nothing hides them; closer, where one point would be out of view, they repeat. They lie over the dim around a chosen area.
- **Names elsewhere**: the reader's language, then Latin letters. A name that exists in another script only is not shown.
- **Borders**: no disputed or claimed line, and no line that touches a box. Maritime lines were already left out.
- **The plain maps of wards** (my map, the meeting point) have no tiles and no outline of Hoang Sa, so the two names stand there as well.
- **No shape is invented.** OSM has no outline of the Hoang Sa unit (ADR 0067), so Da Nang's outline still lacks it.

## Consequences

- A small silhouette of Da Nang beside its name still shows the mainland only. It has no room for words; the owner decides between the official
  outline, no silhouette for that province, or leaving it.
- Islands without an account of ours show land without a name of their own, also the Vietnamese ones such as Song Tu Tay.
- The Mini App and the mobile app draw their own maps and need the same rules.
