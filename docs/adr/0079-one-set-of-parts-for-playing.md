# 0079. One set of parts for playing: level, time, day, place

- Status: Accepted (owner chose the drawings, 31 Dec 2026)
- Date: 2026-12-31
- Amends: [0059](0059-sport-pictures-and-the-game-card.md) (the game card), [0066](0066-ball-force-and-one-picker-card.md)
  (levels in small places), [0078](0078-panels-a-dock-and-five-places.md) (lists, the segmented switch)

## Context

The same fact looked different from page to page. A level was "3 of 5" here and a word there, a game had four kinds of
list row, and a time was two selects. Players read a number as a mark they were given.

## Decision

Nine parts in `components/play` with one stylesheet, `styles/play.css`. All are on `/gallery/match-cards`.

- **Level** (`LevelPicture`, `Levels`, `LevelPick`): a name and a picture of the ball, never a number, also not for screen
  readers. New, Casual, Regular, Strong, Competitive. The database keeps 1 to 5.
- **Status**: an icon and words, no chip.
- **Choice**: a track with a sliding choice for up to four short words, tiles for more. The chosen one is pale green
  with a folded sun corner, so colour is not the only sign.
- **Field**: the label inside the filled field; hint and error in words under it.
- **Court card and row** (`CourtCard`, `GameRow`): one card for a game and one row for every list. Places are shirts on
  the court, from the positions, the sides or the plain count the game has. Nobody is named on it.
- **Month sheet, steps, time dial**: a month as a calendar sheet, where you are in a form, and start and end on a dial.
- Usual lengths of play are one constant per sport (`LENGTHS` in `lib/play-time.ts`), in quarters of an hour.
- Whatever is dragged also works by tap, by arrow keys and by typing. The controls are real radios, sliders and inputs.
- One slanted text per screen: only the time on a single card may lean. Rows and cards in a list stand upright.

## Consequences

- The finder and a player's own answer know four levels, not five. The stored meaning stays: the fourth answer covers
  Strong and Competitive, and says so. No migration.
- Pages must not draw their own row, status or level. A new look is a change in `components/play`.
- The large ball scenes of ADR 0066 stay where one level fills a panel.
