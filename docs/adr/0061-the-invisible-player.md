# 0061. The invisible player: logo, heroes and Home's bands

- Status: Proposed
- Date: 2026-12-24
- Builds on: ADR 0039 (player card, ratings), 0053 (games for individuals), 0059 (visual system, whose
  hero photographs this replaces)
- Changed by: [0062](0062-home-is-the-players-page-and-asking-for-the-location.md): Home has no opening day and
  no bands (points 8 and 9); the last match and the streak are small panels there

## Context

The product is about one missing player. Home opened on today even when today had nothing to join, said
nothing about the match just played and ended without a way on, and the brand was a word in a font. The
owner chose one idea to carry all of it: a kit with nobody in it.

## Decision

1. **The player** (`components/brand`): jersey, shorts, socks and boots in a real athletic pose, "?" on
   the chest. When somebody joins, the body appears from the boots up and the "?" becomes a number.
   Strong, not aggressive; no faces on objects. One action per sport (kick, smash, jump shot, block,
   forehand with its own racket or bat); a sport without one looks around.
2. **Two levels of force.** Heroes, the join, the last match, the closing band and the logo are flat, dark
   and slanted: a court in the sport's colours, a diagonal light, lines, the player. Cards, lists, the map
   and forms stay light and calm; their renders and balls do not change. The player never stands on a
   photograph.
3. **One cut.** The lower edge of a hero and the edges of the bands rise to the right by `--cut` (about
   3 degrees, less on a phone). The giant time and the score lean by 8 degrees. Nothing else slants.
4. **Who is in the kit.** Home and the game page: the viewer once they are coming, else nobody. A full game
   is worn. In a drawn group skin, hair and number differ by the place in the line, always the same way.
   The viewer has one neutral look; nothing is inferred from a name or a profile.
5. **The join plays once, only after the server confirmed the place** (`celebrateJoin`, on the
   `gamesJoined` result; not for a request or the waitlist). The page does not wait for it.
6. **Still first.** The server draws one good moment as inline SVG: no layout shift, no client code. The
   rig is one lazy chunk, loaded when a player is on screen and the browser is idle; one frame loop for all,
   stopped off screen, in a hidden tab and when nobody has anything to do. A player goes twice, breathes for
   14 seconds and rests; it goes again under a mouse or when its state changes. Under reduced motion it
   never moves. Only the drawing shakes, never words or buttons.
7. **The same markup empty and worn.** `data-wear` on the SVG and CSS decide, so a refresh after joining
   changes one attribute and the rig keeps its elements.
8. **Home opens on the nearest day with a place** (`openingDay`): today while the viewer has something on
   or can join a game, else the nearest day with such a game, else today.
9. **The last match and the streak**, on tomato: the latest score both teams confirmed (`getLatestClubResult`),
   and the player's streak of confirmed matches. A lost match has a calm, standing player. Rating
   teammates is offered only while it is possible (`canRateTeammates`) and leads to a small page,
   `/games/rate/[matchId]`; core still decides (ADR 0039).
10. **Brand colours** `--brand-tomato`, `-sun`, `-pitch`, `-ink`, `-cream`, the same in both themes. The
    approved `#ff5b35` gave cream 2.86:1, so the band's tomato is a touch darker (`#fb5229`: cream 3.06:1, for
    the giant score only); text on it is ink.
11. **Icons** (favicon, touch icon, manifest, maskable, the picture of a shared link) are drawn from the
    same paths by `pnpm --filter @scm/web brand-icons` and committed.

## Consequences

- The wide renders, the rolling-ball film and the old landing pictures are deleted; the landing's largest
  paint is its headline. `design/3d` still makes the balls, courts and card pictures.
- The logo's letters are drawn for the present name. A new name (ADR 0012) needs new letters.
- A new sport needs an action in `moves.ts`, or its players look around.
- One more read per club on Home; it applies no timeouts and takes no locks.
