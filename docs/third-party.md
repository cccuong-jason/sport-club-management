# Third-party components with special status

Most dependencies are ordinary, well-known packages pinned in `pnpm-lock.yaml`. This file lists
the ones that need a note: unofficial clients, terms-of-service risk, or licenses to keep an eye
on. Add an entry when a dependency of that kind comes in.

## zca-js (unofficial Zalo client), `apps/worker` only

|              |                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package      | [`zca-js`](https://github.com/RFS-ADRENO/zca-js), exact pin `2.3.0` (published 2026-11-14)                                                                                                                                                                                             |
| License      | MIT                                                                                                                                                                                                                                                                                    |
| Used by      | The inquiry agent's `zalo_personal` transport (ADR 0032): `apps/worker/src/zalo/zca.ts` (session), `apps/worker/src/zalo-login.ts` (QR login CLI)                                                                                                                                      |
| Why          | Zalo OA/ZNS is not available to us (owner decision, 4 Dec 2026); the agent chats from the owner's personal account.                                                                                                                                                                    |
| Risk         | Unofficial: automating a personal account is against Zalo's terms of service. The owner accepts this risk. The account-safety rules of ADR 0032 (send window, caps, warm-up, pause on block) limit it. The library talks to Zalo's web endpoints and can break when Zalo changes them. |
| Isolation    | Only the worker depends on it; core sees the `ZaloTransport` port and tests use fakes. The library is loaded lazily, only when `INQUIRY_AGENT=true` and credentials exist. Its logging and update check are turned off.                                                                |
| Upgrade rule | Keep the exact pin. Before bumping, read the diff of `findUser`, `sendMessage`, `sendTypingEvent` and the listener, and rerun `apps/worker/test/zalo.test.ts` with the fixtures in `apps/worker/test/fixtures/zca/`.                                                                   |

Runtime dependencies it brings in (versions as resolved in the lockfile when it was added):

| Package        | Version | License                       |
| -------------- | ------- | ----------------------------- |
| `crypto-js`    | 4.2.0   | MIT                           |
| `form-data`    | 4.0.6   | MIT                           |
| `json-bigint`  | 1.0.0   | MIT                           |
| `pako`         | 2.2.0   | MIT AND Zlib                  |
| `semver`       | 7.8.6   | ISC                           |
| `spark-md5`    | 3.0.2   | WTFPL OR MIT (used under MIT) |
| `tough-cookie` | 5.1.2   | BSD-3-Clause                  |
| `ws`           | 8.23.1  | MIT                           |

All are permissive. None is copyleft.

## playwright-core (headless Chromium), `packages/crawler` and `apps/worker`

|              |                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package      | [`playwright-core`](https://github.com/microsoft/playwright), exact pin `1.65.2` (the version the web e2e suite already uses)                                                                                                                                                                                                                                                                                                |
| License      | Apache-2.0, no runtime dependencies. The Chromium build it downloads is BSD-3-Clause with third-party notices.                                                                                                                                                                                                                                                                                                               |
| Used by      | The social sources' browser driver (ADR 0033): `packages/crawler/src/browser/playwright.ts`, and the owner's login CLI `apps/worker/src/social-login.ts` (`fb:login`)                                                                                                                                                                                                                                                        |
| Why          | Facebook Pages and groups and TikTok profiles render in the browser; they have no public API for this data.                                                                                                                                                                                                                                                                                                                  |
| Risk         | Automated reading of Facebook and TikTok is against their terms of service for unapproved automation, and the account can be checkpointed or banned. The owner accepts this risk for one dedicated account. ADR 0033 limits it: human pace, small daily budget, stock browser (no stealth, no fingerprint changes, no proxy), no CAPTCHA solving, and a hard stop on any checkpoint, CAPTCHA, login wall or rate-limit page. |
| Isolation    | Loaded lazily, only by the social tick (`SOCIAL_CRAWL=true`) and the login CLI. Every other test and worker uses `fakeBrowserDriver`.                                                                                                                                                                                                                                                                                        |
| Upgrade rule | Keep the exact pin, in step with `@playwright/test` in `apps/web`. After a bump, run `pnpm --filter @scm/crawler exec playwright-core install chromium` on the worker host and rerun the crawler's social tests.                                                                                                                                                                                                             |

## parse5 (HTML parser), `packages/crawler`

|         |                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Package | [`parse5`](https://github.com/inikulin/parse5), exact pin `7.3.0`, with `entities` 6.0.1 (BSD-2-Clause)                                    |
| License | MIT                                                                                                                                        |
| Used by | The Facebook and TikTok parsers (`packages/crawler/src/social/dom.ts`)                                                                     |
| Why     | A spec-compliant parser for rendered pages; the parsers read only post message containers and page data, never author or comment elements. |

Both are permissive. None is copyleft.

## @osmix/pbf (OpenStreetMap PBF reader), `packages/crawler`

|              |                                                                                                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package      | [`@osmix/pbf`](https://github.com/conveyal/osmix), exact pin `0.0.10`, with `pbf` 5.2.1 (BSD-3-Clause)                                                                                                                                      |
| License      | MIT                                                                                                                                                                                                                                         |
| Used by      | The `osm_extract` source (ADR 0038): `packages/crawler/src/osm-extract/parse.ts` streams Geofabrik's Vietnam extract block by block                                                                                                         |
| Why          | A maintained, permissively licensed streaming PBF reader with no native code. One pass over the 335 MB Vietnam file takes about 7 s at about 240 MB RSS.                                                                                    |
| Risk         | Young (0.0.x): its API can change between versions.                                                                                                                                                                                         |
| Isolation    | Only `parse.ts` imports it. Tests build PBF files with its own writer, so a changed format or API fails them.                                                                                                                               |
| Upgrade rule | Keep the exact pin. After a bump, rerun the crawler's `osm-extract-*` tests and one real parse (`pnpm --filter @scm/worker crawl --area provinces --source osm_extract --dry-run` with `CRAWL_CACHE_DIR` set) and compare the venue counts. |

## sharp (image library, native), `packages/core`

|              |     |
| ------------ | --- |
| Package      | [`sharp`](https://github.com/lovell/sharp), exact pin `0.35.6`, the version Next already brings |
| License      | Apache-2.0. Its prebuilt `libvips` is LGPL-3.0-or-later, a separate shared library that is loaded, not linked into our code. |
| Used by      | `packages/core/src/player-card/photo.ts`: writes the picture of a player card anew, without metadata (ADR 0076) |
| Why          | Re-encoding on the server is what makes sure that no place or time of a photo is kept. |
| Isolation    | Imported only when somebody sends a picture. The API bundle leaves it outside; the image copies it beside the bundle. |
| Upgrade rule | Keep the exact pin, in step with Next's. Then run `packages/core/test/player-strengths.int.test.ts` and build the API image. |

## hyparquet (Parquet reader), `packages/crawler`

| | |
| --- | --- |
| Package | [`hyparquet`](https://github.com/hyparam/hyparquet), exact pin `1.35.3`, no dependencies |
| License | MIT |
| Used by | The `overture` source (ADR 0073): `packages/crawler/src/overture/parquet.ts` reads chosen columns of chosen row groups by byte range |
| Why | Pure JavaScript, about 320 KB unpacked. A native reader (DuckDB, Arrow) would add tens of MB to the worker image. Zstandard comes from Node |
| Isolation | Only `parquet.ts` imports it. Tests write real files with `hyparquet-writer` 0.18.12 (MIT, same authors, dev only) |
| Upgrade rule | Keep the exact pin. After a bump, rerun the crawler's `overture-*` tests and one dry run, and compare the counts |

## @clerk/localizations (Clerk's language pack), `apps/web`

|              |     |
| ------------ | --- |
| Package      | [`@clerk/localizations`](https://github.com/clerk/javascript/tree/main/packages/localizations), exact pin `4.28.0` |
| License      | MIT. Its one dependency, `@clerk/shared` `^4.50.0`, is the version `@clerk/nextjs` 7.10.11 already brings. |
| Used by      | `apps/web/src/lib/server/clerk-texts.ts`: the Vietnamese words of Clerk's sign-in and sign-up forms. English is built into Clerk. |
| Why          | Clerk's forms take their words from a resource object only. The pack fills what our `Clerk` messages (`messages/{vi,en}.json`) do not replace. |
| Risk         | Clerk marks the error texts `unstable__errors`, and its form code loads from Clerk's CDN within a major version: a later form can ask for a text the pack does not have, which then shows in English. "Secured by" and "Development mode" are fixed in Clerk's code. |
| Isolation    | Imported on the server only. The layouts of the two pages with a form pass the texts on; no other page and no JS bundle carries them. |
| Upgrade rule | Keep the exact pin, in step with `@clerk/nextjs`: take the release whose `@clerk/shared` range starts at the version in the lockfile. Then run `apps/web/tests/clerk-texts.test.tsx`, which lists texts left in English and keys Clerk no longer knows. |

## Crawl data and web sources (no package), `packages/crawler`

Data the crawler ships with or reads from other people's sites (ADR 0035). Each web source is a
row in `crawl_sources` and can be switched off without a deploy.

| Source                                                                                                                                                                 | Terms / license                                                                                        | How we use it                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Natural Earth 1:10m admin 0 and admin 1                                                                                                                                | Public domain                                                                                          | `config/vietnam-boundary.json` (simplified outline), province bounding boxes in `config/areas.json`                                                                                                                                                                                                                                                                                                                                                                         |
| Wikidata                                                                                                                                                               | CC0                                                                                                    | Province and district labels and ISO 3166-2 codes in `config/areas.json`                                                                                                                                                                                                                                                                                                                                                                                                    |
| Resolution 202/2025/QH15 (National Assembly)                                                                                                                           | Public law                                                                                             | The 34 provincial-level units and which former provinces merged                                                                                                                                                                                                                                                                                                                                                                                                             |
| GSO administrative unit code list (Decision 19/2025/QD-TTg, NASC resolutions up to 388/NQ-UBTVQH16), via the mirror `thanglequoc/vietnamese-provinces-database` v5.2.0 | Official legal documents, not protected by copyright (IP Law Art. 15); the mirror is MIT               | `config/wards.json` (3,321 wards, communes and special zones: code, province, kind, name), rebuilt by hand with `scripts/build-wards.mjs` (ADR 0046). The mirror's GIS layer is not used                                                                                                                                                                                                                                                                                    |
| GSO administrative unit list of March 2025, with the former districts, via the mirror `thanglequoc/vietnamese-provinces-database` v2.4.0 (commit fac63085) | Official data; the mirror is MIT | `apps/web/src/lib/server/former-names.json`, the former names of today's areas, made by `packages/crawler/scripts/build-former-names.mjs` (ADR 0095) |
| NASC resolutions 1654/NQ-UBTVQH15 to 1687/NQ-UBTVQH15 on the arrangement of commune-level units (Official Gazette, congbao.chinhphu.vn)                                | Official legal documents, not protected by copyright (IP Law Art. 15)                                  | `config/ward-mapping.json` (10,565 former units and the current unit each became, with the resolution number per row; 580 split units on a review list), parsed by `scripts/build-ward-mapping.mjs` from the gazette PDFs (ADR 0047)                                                                                                                                                                                                                                        |
| DuckDuckGo HTML (`html.duckduckgo.com/html/`)                                                                                                                          | robots.txt allows `/html/`                                                                             | One query per 20 s; a challenge page is recorded (`search_challenged`), never solved                                                                                                                                                                                                                                                                                                                                                                                        |
| SearXNG (`SEARXNG_URL`)                                                                                                                                                | Instance run by the owner                                                                              | Preferred keyless search                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| thegioithethao.vn, toplist.vn, datsan247.com                                                                                                                           | Copyright notices; datsan247.com forbids unlawful copying of its content                               | Facts and at most 5 photo URLs per venue as observations; descriptions are never stored; snapshots are private. Legal review open (ADR 0035)                                                                                                                                                                                                                                                                                                                                |
| sanbong.vn, datsan.vn, sannhanh.vn, bongdafutsal.com                                                                                                                   | robots.txt blocks AI crawlers                                                                          | Not read                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| OpenStreetMap via Geofabrik (`download.geofabrik.de/asia/vietnam-latest.osm.pbf`)                                                                                      | ODbL 1.0, "© OpenStreetMap contributors"; Geofabrik asks for at most daily downloads of the dated file | `osm_extract` (ADR 0038): md5 checked at most every 20 h, the file downloaded only when it changed, parsed once. Every area document records the licence, attribution and extract version. Public pages showing OSM facts must credit OpenStreetMap. Ward outlines (`admin_level=6`) are built from the cached extract into `CRAWL_CACHE_DIR` only (never committed) and place venues by pin; ward pages placed that way carry the notice (`AreaPage.boundaries`, ADR 0047) |
| Overture Maps Places (`stac.overturemaps.org`, public S3 bucket) | By record source: CDLA-Permissive-2.0 (Meta, Microsoft and others), Apache-2.0 with NOTICE (Foursquare: Copyright 2024 Foursquare Labs, Inc.; transformed by Overture, filtered and changed by us), CC0-1.0 (AllThePlaces) | `overture` (ADR 0073): one release a month, read by byte range, off until the owner turns it on. Records with any other licence are dropped. Every stored document keeps each record's sources and licences; pages that use it credit "Overture Maps Foundation" with a link to docs.overturemaps.org/attribution/ |
| Common Crawl (`data.commoncrawl.org`)                                                                                                                                  | Common Crawl terms of use; robots.txt welcomes downloads over https                                    | `commoncrawl` (ADR 0038): index files and archived pages by byte range, one request per second, polite 503 retries, results cached. Pages that yield a venue are re-fetched live under robots.txt. Hosts that block AI crawlers are not read from the archive either                                                                                                                                                                                                        |

## Lighthouse CI (`@lhci/cli`), CI only, `tooling/lighthouse`

|               |                                                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package       | [`@lhci/cli`](https://github.com/GoogleChrome/lighthouse-ci), exact pin `0.16.1` (published 2026-11-11), with `lighthouse` 13.6.0                                                                                                                                                                 |
| License       | Apache-2.0 (both)                                                                                                                                                                                                                                                                                 |
| Used by       | `.github/workflows/lighthouse.yml` only (ADR 0042). Never shipped, never part of the pnpm workspace.                                                                                                                                                                                              |
| Install       | `npm ci --prefix tooling/lighthouse --ignore-scripts` from its own `package-lock.json`, in the Lighthouse job only                                                                                                                                                                                |
| Licence check | `pnpm --filter @scm/ci licences tooling/lighthouse` runs before Lighthouse: every installed package's licence must be on the allowlist in `tooling/lighthouse/licences.json`, or be a reviewed exception for that package and that exact licence string. An exception that matches nothing fails. |
| Upgrade rule  | Keep the exact pin. Bump only to a release at least two weeks old, run `npm install --ignore-scripts` in `tooling/lighthouse`, then the licence check, and compare one CI run's numbers with the baseline.                                                                                        |

Licences in the installed tree at 0.16.1 (322 packages; 17 optional binaries for other platforms
are not installed): MIT 251, ISC 27, Apache-2.0 16, BSD-3-Clause 9, BlueOak-1.0.0 7,
BSD-2-Clause 6, MIT OR CC0-1.0 2, 0BSD 1, PSF-2.0 1 (`argparse`), MPL-2.0 1 (`axe-core`, file-level
copyleft, used unmodified), and one exception:

| Package                      | Licence            | Why it is acceptable                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sentry` 0.50.0 (Sentry CLI) | FSL-1.1-Apache-2.0 | Pulled in by `lighthouse` -> `@sentry/node` -> `@sentry/bundler-plugins`. The Functional Source License allows any use except a competing product, and each release becomes Apache-2.0 after two years. It runs nowhere here: install scripts are off (its binary is never downloaded) and Lighthouse's error reporting stays off. |

## Outlines and road graph (OpenStreetMap data), `map_areas` and the router

Derived from the same Geofabrik extract as above (ODbL 1.0, "© OpenStreetMap contributors"), by the worker and by
`deploy/selfhost/router-build.sh` (ADR 0067). Neither is committed. Every answer names OpenStreetMap and the licence, and the
map shows the notice. Share-alike: both are derived databases, so whoever asks for them gets them under ODbL; keep them
apart from club data, and do not mix in shapes from a source ODbL does not allow.

## Container base images, `Dockerfile`, `deploy/compose.yml` and `deploy/selfhost/compose.yml`

| Image                                                      | Pin                                                                         | License                                                                     | Used for                                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `node:22.23.5-bookworm-slim`                               | digest `sha256:be979e55...d6eb` (multi-arch index)                          | Node.js MIT; Debian packages under their own licences                       | Every stage of the API, worker and web images                                           |
| `caddy:2.11.8-alpine`                                      | digest `sha256:003a9780...36f0`                                             | Apache-2.0                                                                  | TLS in front of the API on the VPS                                                      |
| `postgis/postgis:17-3.5`                                   | digest `sha256:01a6a70e...b6f6` in `deploy/selfhost/compose.yml`; tag in CI | PostgreSQL License, GPL-2.0 (PostGIS, run as a separate server, not linked) | Self-host database and its `pg_dump` (ADR 0049); CI smoke test and integration jobs     |
| `cloudflare/cloudflared:2026.11.2`                         | digest `sha256:55c7e3e8...a3af6` (multi-arch index)                         | Apache-2.0                                                                  | Self-host: outbound tunnel, the only way in (ADR 0049)                                  |
| `rclone/rclone:1.75.2`                                     | digest `sha256:2687085f...3eb5` (multi-arch index)                          | MIT                                                                         | Self-host: copies the nightly dumps to R2 (ADR 0049)                                    |
| `ghcr.io/valhalla/valhalla:3.9.3` | digest `sha256:cf618cca...7e9d` (multi-arch index) | MIT; Ubuntu packages under their own licences | Self-host, optional: the way to a pitch, from our own machine (ADR 0067) |
| `wrangler@4.173.1` (npm, run with `npx`, not a dependency) | exact version in `apps/edge/scripts/deploy.ts`                              | MIT OR Apache-2.0                                                           | Deploys the edge Workers from the owner's machine (ADR 0050); never in CI or the images |

The worker image also contains the Chromium headless shell that `playwright-core` installs
(BSD-3-Clause with third-party notices, see playwright-core above) and the Debian libraries it
needs. Bump a base by changing its tag and digest together; CI builds and smoke-tests the result.

## Fonts (Nunito, Be Vietnam Pro, Info Condensed, Saira), `apps/web`

|         | Nunito                                                                                  | Be Vietnam Pro                                                                                                         |
| ------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Source  | [`google/fonts`](https://github.com/google/fonts/tree/main/ofl/nunito), weights 800-900 | [`google/fonts`](https://github.com/google/fonts/tree/main/ofl/bevietnampro) version 1.002, weights 400, 500, 600, 700 |
| License | SIL Open Font License 1.1, no reserved font name                                        | SIL Open Font License 1.1, no reserved font name                                                                       |
| Used by | `apps/web/src/styles/fonts.css` (`--font-num`): headings, times and numbers             | Same file (`--font-body`): everything else                                                                             |

The files in `apps/web/src/styles/fonts` are cut from the originals by `design/fonts/build.py`: fewer
letters, no hinting, and Nunito's weight axis limited to 800-900. The OFL allows this; each licence
text is next to the files. We serve them ourselves, so there is no request to a font service, at
build time or at runtime.

**Info Condensed** (`--font-info`) is IBM Plex Sans Condensed 1.3, weights 500 and 600, from
[`google/fonts`](https://github.com/google/fonts/tree/main/ofl/ibmplexsanscondensed), SIL Open Font License 1.1 with the reserved
font name "Plex". Cut files are a modified version, so ours carry another name inside and out; the licence with IBM's
copyright is `InfoCondensed-OFL.txt`.

**Saira** (`--font-display`, ADR 0087) is one cut, weight 800 upright at normal width, of
[`google/fonts`](https://github.com/google/fonts/tree/main/ofl/saira), SIL Open Font License 1.1, no reserved font name. The licence
is `Saira-OFL.txt`.

## qrcode-generator (QR encoder), `apps/web` server components only

|              |                                                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Package      | [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator), exact pin `2.0.4`, no dependencies                                                                                                                                      |
| License      | MIT                                                                                                                                                                                                                                              |
| Used by      | `apps/web/src/components/games/PaymentQr.tsx` draws the VietQR a player scans to pay a game's organiser (ADR 0053) as one SVG path on the server. No client JavaScript ships.                                                                    |
| Why          | The payment code must be scannable without a third-party image service (the payload names a bank account and amount, so it never leaves our server). The payload itself is built in core (EMVCo VietQR, ADR 0022); this package only encodes it. |
| Upgrade rule | Keep the exact pin. After a bump, scan a game's code with a banking app in light and dark mode before committing.                                                                                                                                |

## Drawn cities (OpenStreetMap data), `apps/web`

`apps/web/src/lib/city-shapes.ts` is a simplified drawing of Ho Chi Minh City and Hanoi made by
`design/maps/build.mjs` from OpenStreetMap ward outlines and OpenFreeMap water tiles (ODbL 1.0, schema
(c) OpenMapTiles). It is a produced work, used by the first questions (`/welcome`). The landing's city
at night is a render whose river and streets come from the same data, so that page shows
"© OpenMapTiles © OpenStreetMap" on the picture, with a link (ADR 0081). One of the landing's
phone screens shows the app's own map, with its credit in the picture; the foot repeats it.

## Venue photographs (Unsplash), `apps/web`

The landing's two bands and its wall of screens show twelve photographs from [Unsplash](https://unsplash.com), under the
[Unsplash licence](https://unsplash.com/license): free to use and change, also commercially, no credit needed; not to be sold
unchanged or collected into a rival service. The page shows no credit line (owner decision, 1 Jan 2027).

- Files: `apps/web/public/landing/photo-*.webp`, cut by `design/landing/build_photos.py`, which holds the id of every photo.
- They are illustrations. The page never says or suggests that one is a venue in our list.
- Each was looked at in full size. Left out of the first choice: `1434648957308-5e6a859697e8` (sponsor boards, a club's name, faces),
  `1771909720886-a90afd1b37f5` (a sponsor's banner with portraits), `1553627220-92f0446b6a5f` (a brand on the ball).

## maplibre-gl (map renderer) and OpenFreeMap (tiles), `apps/web` only

|              |                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Package      | [`maplibre-gl`](https://github.com/maplibre/maplibre-gl-js), exact pin `6.23.0`                                                                                                                                                                              |
| License      | BSD-3-Clause                                                                                                                                                                                                                                                 |
| Used by      | The Games map (ADR 0055): `apps/web/src/components/games-map/MapCanvas.tsx`, loaded lazily on `/games` only (its own chunk and a separate web worker file)                                                                                                   |
| Service      | Vector tiles and glyphs from [OpenFreeMap](https://openfreemap.org) (`tiles.openfreemap.org`, no key, no SLA). Data (c) OpenStreetMap contributors (ODbL), schema (c) OpenMapTiles; the attribution control is always shown. Never `tile.openstreetmap.org`. |
| Risk         | A free service with no SLA: if it is down the map is blank, the list still works. The ADR 0054 fallback is Protomaps PMTiles on our R2, which changes `MAP_TILES_URL`, `MAP_GLYPHS_URL` and `MAP_HOSTS` in `apps/web/src/lib/map-style.ts`.                  |
| Upgrade rule | Keep the exact pin. After a bump: rebuild, check `/games` first-load JS (the map must stay out of it), and run `e2e/games-map.spec.ts` at both viewports.                                                                                                    |

Runtime dependencies it brings in (versions as resolved in the lockfile when it was added):

| Package                             | Version   | License           |
| ----------------------------------- | --------- | ----------------- |
| `@mapbox/jsonlint-lines-primitives` | 2.0.3     | MIT               |
| `@mapbox/point-geometry`            | 1.1.0     | ISC               |
| `@mapbox/tiny-sdf`                  | 2.3.0     | BSD-2-Clause      |
| `@mapbox/unitbezier`                | 1.0.0     | BSD-2-Clause      |
| `@mapbox/vector-tile`               | 3.0.0     | BSD-3-Clause      |
| `@maplibre/geojson-vt`              | 7.1.1     | ISC               |
| `@maplibre/maplibre-gl-style-spec`  | 27.6.0    | ISC               |
| `@maplibre/mlt`                     | 1.6.1     | MIT OR Apache-2.0 |
| `@maplibre/vt-pbf`                  | 4.3.5     | MIT               |
| `@types/geojson`                    | 7946.0.16 | MIT               |
| `bidi-js`                           | 1.1.0     | MIT               |
| `earcut`                            | 3.2.5     | ISC               |
| `gl-matrix`                         | 3.4.4     | MIT               |
| `json-stringify-pretty-compact`     | 4.0.0     | MIT               |
| `kdbush`                            | 4.1.0     | ISC               |
| `minimist`                          | 1.2.8     | MIT               |
| `murmurhash-js`                     | 1.0.0     | MIT               |
| `pbf`                               | 5.2.1     | BSD-3-Clause      |
| `potpack`                           | 2.1.0     | ISC               |
| `protocol-buffers-schema`           | 3.6.1     | MIT               |
| `quickselect`                       | 3.0.0     | ISC               |
| `require-from-string`               | 2.0.2     | MIT               |
| `tinyqueue`                         | 3.0.0     | ISC               |
| `zustand`                           | 5.1.0     | MIT               |

All are permissive. None is copyleft.

## Card pictures on the device (ADR 0076)

| What                                              | Version | Licence    |
| ------------------------------------------------- | ------- | ---------- |
| `@mediapipe/tasks-vision` (code and WebAssembly)  | 0.10.35 | Apache-2.0 |
| BlazeFace (short range) model, `vision/face`      | 1       | Apache-2.0 |
| Selfie Segmentation model, `vision/people`        | 1       | Apache-2.0 |

Copyright The MediaPipe Authors / Google. The models are unchanged files from `storage.googleapis.com/mediapipe-models`; their model
cards name the licence. Version 0.10.35 is fixed: later ones send usage data to Google.

The ward outlines in `apps/web/public/card/city.svg` are simplified from OpenStreetMap, (c) OpenStreetMap contributors, ODbL 1.0.

## RubberSegment of React Bits (copied source), `apps/web`

|              |                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source       | [`DavidHDev/react-bits`](https://github.com/DavidHDev/react-bits), `src/ts-default/Micro/RubberSegment`, commit `4c1952cc`. Changed for our tracks (ADR 0093); not a package.   |
| License      | MIT + Commons Clause, Copyright (c) 2026 David Haz. The notice: `apps/web/src/components/rubber/LICENSE-react-bits.md`. Keep it beside the files.                               |
| Used by      | `slots.ts` and `ride.ts` in `apps/web/src/components/rubber`: the moving thumb of tabs and choices.                                                                             |
| Risk         | Use and change inside our application are allowed, also commercially. Selling or redistributing the component itself, alone, in a bundle or ported, is not: never publish it.   |
