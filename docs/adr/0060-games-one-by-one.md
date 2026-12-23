# 0060. Finding a game: piles on the map, one card per game, the map follows

- Status: Proposed
- Date: 2026-12-24
- Builds on: ADR 0053 (games for individuals), 0055 (map stack, location privacy), 0057 (host
  reliability). Changes the look and the list of 0055; its stack, camera padding, search and
  privacy rules stand.

## Context

The Games page listed every game as a row or a card of text beside the map. With about 90 games at
23 places the owner found it "too many words", and several games at one time looked like one game.

## Decision

1. **Markers are ball cutouts.** A place is one marker: the balls of up to three sports played
   there and the number of games, or the kick-off time of its only game. Markers whose drawn boxes
   would meet merge into a pile; `markerBox` (`lib/map-clusters.ts`) is both the drawn size and the
   box the no-overlap rule uses. Places no zoom can separate still fan out. There is no popup.
2. **The list is an overview, then one game at a time.** Over an area: a stack of bands, one per
   sport. A sport, or a place tapped on the map, opens its games as a rail of kick-offs and a card
   per game. On the rail a stop is a time and a circle is one game by one host, with a ring segment
   per place, so three games at 18:00 are three people's games.
3. **The map follows the list.** Choosing a game flies to its place at street zoom and labels the
   marker with the place's name; "Back" restores the view from before. The places to look at are a prop
   (`lookAt`), so the list never drives the map by hand. Reduced motion jumps instead of flying.
4. **Counts are real.** They come from the pins, not from the games the list has loaded. When the
   pins stop at their limit the numbers read "90+" and the list says so. Later games load at the
   end of the rail (`moreGamesAction`), and nothing shows past the time the list is complete to.
5. **Names stay where they were.** The feed carries the number of places taken and the organiser's
   public name. Other players' initials appear only for a game the viewer is in or runs, read from
   their own view of that game (`buildGameView`). No API was widened. Shirts show how many are in,
   never who plays where.
6. **The game page** opens with the kick-off, the place and the join button over the sport's
   picture, then the people and "before you go" side by side, with a still map of the venue.

## Consequences

- Hovering a card no longer lights a pin and the list no longer follows a hovered pin
  (`list-sync.ts` is gone): choosing does both.
- Without JavaScript the page lists the loaded games as plain links.
- The rail, the cards, the ball row and the map are lazy chunks, so `/games` stays under the 240 KB
  budget.
