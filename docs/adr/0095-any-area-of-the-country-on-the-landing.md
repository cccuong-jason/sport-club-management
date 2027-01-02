# 0095. Any area of the country in the landing's search

- Status: Proposed (asked for by the owner on the running page; the built page waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0067 (areas by outline and GSO code), 0046 and 0047 (the ward list, former units), 0063 and 0090 (the finder)
- Amends: ADR 0063 (the areas a visitor can name)

## Context

The search offered the former districts of two cities and four more cities by name, while the games map already knew every
province, ward and commune. People also still say the districts that ended in July 2025.

## Decision

- **One list for the whole product:** the 34 provinces and the wards and communes of `map_areas`, by GSO code. The address says
  `area=27058` or `area=79`, the same as `/games`, the form for a new game and the way through sign-in.
- **What is inside is inside.** The server finds each game's ward by its outline (`unitsAt`). A chosen ward or province shows the
  games within its border, as the games map does, and no longer those "within 6 km". Around the visitor ("near me") the 6 km stay,
  now anywhere in the country, so the page no longer offers another city.
- **A province, then a ward of it** (`AreaSheet`, loaded when the question is pointed at, focused or opened). On a computer the two lists stand side by
  side, on a phone it is a sheet at the lower edge with one step after the other and a way back. One field steers them as a combobox: up and
  down, Enter or right opens a province, left goes back. Until it is there, and without JavaScript, the provinces are links.
- **Games are counted only where there are some;** those areas stand first, then the names in order. When the page does not carry every
  game, the number has a plus, as the heading has, and the server is asked again for the chosen area.
- **An area without a game can be chosen.** The page then says so, offers to open one, and names the nearest ward that has one.
- **The order of a search:** areas with games, then those of the province looked at, then the others; in each the closest name first. The page
  sends the province and the codes of its areas with games along, so the answer stays the same for everybody who asks the same.
- **Search by name** at `/api/map/areas/search`: accents, case and kind aside, also by the former district, ward, commune or
  province. The answer says which former name matched. Public, with the budget of the other map reads; nothing typed is kept.
- **Former names** are a file of the web server (`lib/server/former-names.json`, 327 KB, never sent), made by
  `packages/crawler/scripts/build-former-names.mjs` from the 2025 resolutions (ADR 0047), the last three-level GSO list of March 2025 (the
  resolutions name a district only where a ward's name needs it) and the former provinces in `areas.json`. A ward made of parts of
  several districts is found by each of them.
- **Older links keep working:** `area=quan-7` still means 6 km around the middle of that district, `city=ha-noi` the city. Nothing makes them any more.

## Consequences

- A ward is small, so a choice of one more often has no game; the nearest place that has one answers that.
- The nearest place is the nearest of the games the page carries (the soonest 60). With more games than that the server should look for it.
- A game without a position is found by its province only, when its address names one.
- The Mini App and the mobile app have the lists (`GET /v1/map/areas`) but not yet the search by name.
