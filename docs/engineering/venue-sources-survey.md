# Venue sources for eight sports: survey (2 January 2027)

Scope: football, futsal, badminton, pickleball, tennis, basketball, volleyball, table tennis, in
Vietnam. robots.txt and terms were read on 2 January 2027 with the crawler's own user agent. The
rules are those of ADR [0020](../adr/0020-crawl-sources-and-terms.md),
[0035](../adr/0035-crawler-vietnam-scope-and-keyless-sources.md) (a site that refuses AI crawlers
is a no) and [0058](../adr/0058-multi-sport-venues-exa-and-extraction-v2.md).

**Numbers:** "read" was counted in the data itself, "sitemap" is the number of venue pages a site
lists (an upper bound, other sports and old entries included), "none" means we found no list.
**Grade:** A = surveyed or official, B = the venue or a platform it deals with, C = copied or
written by third parties. **Verdict:** use / ask (permission first) / no.

## Open data

| Source | Sports | Venues | Licence | robots.txt | How | Fresh | Grade | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [OpenStreetMap, Geofabrik extract](https://download.geofabrik.de/asia/vietnam.html) | all | read: 2,434 (2,092 football, 342 others); 2,626 more courts have no name | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | disallows the file; read as a dataset download (ADR 0038, owner) | open file, in use (`osm_extract`) | daily | A for place and sport, weak on phone and price | **use** |
| [Overture Places](https://docs.overturemaps.org/guides/places/) | 7, no futsal | read: 2,203 (football 1,254, badminton 414, pickleball 359, tennis 160, basketball 47, volleyball 13, table tennis 12) | [per record](https://docs.overturemaps.org/attribution/): CDLA-Permissive-2.0, Apache-2.0, CC0 | dataset download | open file, in use (`overture`, off, probation) | monthly | B | **use**, on probation until judged |
| [Foursquare OS Places](https://huggingface.co/datasets/foursquare/fsq-os-places) | all | not read | Apache-2.0 | n/a | file behind a login and a contact form | monthly | B | **no**: owner's decision, 2 Jan 2027 |
| [Wikidata](https://query.wikidata.org/) | stadiums | read: 62 sports venues, 43 with a point | CC0 | allowed | public query | slow | A | **no**: big stadiums, golf and race tracks only |
| [Long An sports facilities](https://data.tayninh.gov.vn/dataset/danh-sach-cong-trinh-th-thao) | tennis, halls | read: 9 | CC BY | dump allowed, `/api/` not | CSV | 2023 | A | **no**: nine rows, one names a sport of ours |
| [Tay Ninh licensed sports businesses](https://data.tayninh.gov.vn/dataset/kinhdoanh_hd_tdtt) | mixed | read: about 50 rows, few of our sports | none stated | allowed | XLSX | May 2026 | B | **ask**: no licence, company names, no points |
| [Can Tho, sports](https://data.cantho.gov.vn/dataset/1694) | - | business figures | non-commercial | none | XLSX | 2026 | - | **no**: licence |
| Hai Phong portal, data.gov.vn, 60 other provincial portals | - | none | - | - | - | - | - | none found: no list of venues, or no answer |

## Official bodies

| Source | Result | Verdict |
| --- | --- | --- |
| [Sports administration](https://tdtt.gov.vn/), [tennis](https://vtf.org.vn/), [volleyball](https://vfv.org.vn/) and [professional basketball](https://vba.vn/) bodies | news, rules and fixtures; no venue list found in their menus and sitemaps | no list |
| Provincial sports departments | procedures for the business licence, no public list of licence holders found by search | worth asking: each department holds that list |
| Universities, district sports centres | single pages and PDFs, no common list | later, page by page through `web_page` |

## Booking sites and directories

| Source | Sports | Venues | Terms | robots.txt | How | Grade | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [onto.vn](https://onto.vn/san) | football, badminton, pickleball, tennis, basketball, volleyball, table tennis | sitemap: 119 | none found | allows `/san/`, `/field-booking/` by name | schema.org page: name, point, address, sports, lowest price | B | **use**, on probation |
| [pickleballplus.vn](https://pickleballplus.vn/) | pickleball | sitemap: 355 | none found | allows | schema.org page, in use | B | **use** |
| [zidosport.com](https://zidosport.com/vi/terms) | 5 of ours, also gyms | sitemap: 2,551, roughly half of our sports by name | booking rules only, nothing on reading or reuse | allows | schema.org page, in use; Ha Noi, HCMC, Quang Ngai | B-C: the site calls most entries unverified | **use** |
| [toplist.vn](https://toplist.vn/) | badminton, tennis, pickleball besides football | 8 more articles found | none found | empty | article list, in use for football | C | **use** as is; 8 articles are not worth more code |
| [datsan.com.vn](https://datsan.com.vn/dieu-khoan) | pickleball, badminton, football, tennis | read: 235 | nothing on reading or reuse | allows `/san/` | page text, no point | C: "taken from public sources" | **no**: a copy, no witness of its own |
| [mia.vn](https://mia.vn/robots.txt) | badminton, pickleball, tennis | 41 articles | none found | allows, AI crawlers by name | article text | C | later, through `web_page` |
| [alosan.vn](https://alosan.vn/robots.txt) | badminton, tennis, football | sitemap: 456 | none found | allows | venue and list pages answered 504 again, as in December | B | **ask**: cannot be read |
| [thegioithethao.vn](https://thegioithethao.vn/dieu-khoan-su-dung) | all | sitemap: about 3,000 | **forbids unauthorised commercial use; all content is theirs** | allows | in use for football | B | **use**: permission stated by the project owner on 2 Jan 2027 |
| [sporta.vn](https://sporta.vn/dieu-khoan-su-dung) | all but table tennis and futsal | sitemap: 3,770 | **forbids copying or reuse without consent** | allows | page with point, address, sport | B | **use**: permission stated by the project owner on 2 Jan 2027 |
| [alodatlich.com](https://alodatlich.com/robots.txt) | all | sitemap: 3,184 | none found | **refuses AI crawlers** by name, `use=reference`; open to others but for closed paths | page with point, address, sports, courts | B | **use**: permission stated by the project owner on 2 Jan 2027 |
| [hisport.vn](https://www.hisport.vn/robots.txt) | badminton, pickleball | sitemap: 13 | - | **refuses AI crawlers** | - | B | no |
| [pickcourt.com](https://www.pickcourt.com/dieu-khoan-su-dung) | badminton, pickleball | few | **forbids scraping**; partly copied from alobo | allows | - | C | no |
| [tim-san.com](https://tim-san.com/dieu-khoan-su-dung) | all | - | **forbids bots and scripts** | none | - | - | no |
| [courtsoftheworld.com](https://www.courtsoftheworld.com/terms/) | basketball | "50+" | **forbids scraping and bulk copies** | allows | - | B | ask |
| [reclub.co](https://reclub.co/terms-of-service) | racket sports | - | **forbids scrapers**; has a partner programme | allows | - | B | ask |
| [angloinfo.com](https://www.angloinfo.com/robots.txt), picki.vn | mixed | few | - | **refuse AI crawlers** | - | C | no |
| pickleheads.com, playtomic.io, foody.vn, trangvangvietnam.com, pickoland.com | - | - | - | answered 403 | - | - | no |
| playpickleball.com, bongban.vn | - | no list for Vietnam found | - | allows | - | - | no list |
| lool.vn, racketgo.com, alobo.vn, thepicklebase.com, sanbong.vn, thethaophui.com | - | - | refused on 23 Dec 2026 (ADR 0058) | - | - | - | no |
| Google Maps, Facebook groups, Zalo | - | - | terms; owner's hard limit | - | - | - | no |

## What ODbL means for our data

- Show "(c) OpenStreetMap contributors" with a link wherever OSM facts appear.
- Our venues are matched and merged with OSM, so we treat the merged venue facts as a derivative
  database: if used in public, that database must be available under the ODbL to those who ask.
- It covers venue facts, not accounts, games or clubs.
- Every observation keeps its `source` and `origin`, so each source's part can be given out or
  removed by itself. This is our reading, not legal advice (ADR 0073, section 4).

## Permission

The project owner told us on 2 January 2027 that they have permission from sporta.vn, alodatlich.com
and thegioithethao.vn. We have not seen its text. What we take from it is in
[ADR 0089](../adr/0089-venues-of-every-sport.md).

Two things seen on the pages themselves:

- sporta.vn and alodatlich.com show a venue's phone number only after signing in. sporta.vn also has
  the number in the page's description. Neither is read.
- Many addresses on sporta.vn start with a Google Maps plus code. Part of its list probably comes
  from Google Maps. The owner may want to ask sporta.vn where its data is from.

## Worth asking, best first

1. alosan.vn: 456 pages, allowed but its server fails.
2. Provincial sports departments: lists of licensed sports businesses.
3. courtsoftheworld.com (basketball) and reclub.co (partner programme).

Nobody has been contacted by us.

## Measured on 2 January 2027

A dry run over the whole country into an in-memory database: OpenStreetMap, Overture and every page of
six sites (12,330 listings). No site refused us. Nothing was written to production.

| | Venues |
| --- | --- |
| After removing duplicates | 12,229 |
| Without a map pin (cannot be on the map) | 3,822 |
| Known to two or more sites | 1,537 (13%) |
| Two sources name the same sport | 1,333 (11%) |
| New: in neither OpenStreetMap nor the football list of thegioithethao.vn | 8,414 |
| New, and two sources name the same sport | 1,035 |

alodatlich.com and zidosport.com often give the same pin to the metre, so they count as one source here.

**Two sources are not always independent.** zidosport.com carries Google place numbers, alodatlich.com
its pins, and a quarter of sporta.vn's addresses a Google Maps code. Of the 1,035:

| | Venues |
| --- | --- |
| A source with data of its own (Overture, from Facebook pages, or onto.vn) and a different pin or text | 262 |
| Such a source, but the same pin within 3 m, or the same name and street text | 206 |
| Directories only; none says where its list comes from | 567 |

Without the sporta.vn entries that carry a Google code, 1,035 becomes 979 and 262 becomes 233.

40 random venues of this group (10 each of tennis, football, badminton, pickleball) against a third page:
14 confirmed (35%), 1 out of date (2.5%), 25 on no third page (62.5%).

| Sport | Venues | New | New, two sources agree | of these with a pin |
| --- | --- | --- | --- | --- |
| football | 6,021 | 2,513 | 195 | 195 |
| pickleball | 3,275 | 3,132 | 419 | 328 |
| badminton | 2,561 | 2,480 | 410 | 376 |
| tennis | 509 | 377 | 34 | 34 |
| basketball | 162 | 103 | 4 | 4 |
| volleyball | 126 | 84 | 2 | 2 |
| table tennis | 83 | 74 | 0 | 0 |
| futsal | 9 | 5 | 0 | 0 |

A venue with several sports counts once in each.

| Source | Venues | Only there |
| --- | --- | --- |
| thegioithethao.vn, all sports | 3,525 | 2,799 |
| alodatlich.com | 2,819 | 1,828 |
| OpenStreetMap | 2,349 | 2,233 |
| sporta.vn | 2,237 | 1,685 |
| Overture | 2,108 | 1,541 |
| zidosport.com | 1,189 | 486 |
| pickleballplus.vn | 119 | 68 |
| onto.vn | 83 | 52 |

### Accuracy

46 random listings (fixed seed, thin sports drawn more often), each looked up on a second public page.
Confirmed means that page names the same venue, place and sport.

| Source | Checked | Confirmed | Wrong | No second page |
| --- | --- | --- | --- | --- |
| onto.vn | 6 | 5 (83%) | 0 | 1 |
| alodatlich.com | 12 | 9 (75%) | 1, pin 1.6 km off | 2 |
| thegioithethao.vn, all sports | 14 | 7 (50%) | 1, a seller of artificial turf | 6 |
| sporta.vn | 14 | 5 (36%) | 1, tennis read as football (fixed) | 8 |

None reaches 90%, so none goes in. Most of the rest is unproven rather than wrong, and samples this
small say little about the exact share. zidosport.com and pickleballplus.vn were not in the sample.

### By province (new venues)

| Province | All | New | New, agreed | Football | Futsal | Badminton | Pickleball | Tennis | Basketball | Volleyball | Table tennis |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ho-chi-minh-city | 3649 | 2712 | 532 | 662 | 5 | 997 | 916 | 205 | 51 | 13 | 40 |
| ha-noi | 2878 | 1911 | 200 | 449 | 0 | 414 | 976 | 87 | 13 | 2 | 18 |
| da-nang | 669 | 450 | 69 | 93 | 0 | 122 | 232 | 25 | 4 | 2 | 1 |
| dong-nai | 567 | 381 | 33 | 98 | 0 | 229 | 51 | 2 | 3 | 4 | 2 |
| hai-phong | 503 | 332 | 38 | 76 | 0 | 46 | 209 | 7 | 4 | 1 | 0 |
| dong-thap | 521 | 239 | 11 | 141 | 0 | 59 | 21 | 16 | 3 | 4 | 2 |
| bac-ninh | 309 | 199 | 12 | 78 | 0 | 38 | 83 | 0 | 0 | 2 | 0 |
| lam-dong | 255 | 181 | 12 | 63 | 0 | 82 | 38 | 5 | 0 | 3 | 0 |
| quang-ninh | 248 | 178 | 21 | 48 | 0 | 27 | 103 | 0 | 2 | 0 | 0 |
| can-tho | 151 | 142 | 15 | 50 | 0 | 67 | 28 | 1 | 1 | 3 | 0 |
| tay-ninh | 138 | 132 | 12 | 60 | 0 | 53 | 17 | 3 | 0 | 6 | 0 |
| khanh-hoa | 186 | 128 | 18 | 63 | 0 | 25 | 29 | 6 | 4 | 6 | 2 |
| phu-tho | 132 | 122 | 3 | 50 | 0 | 11 | 60 | 1 | 1 | 2 | 0 |
| an-giang | 153 | 120 | 7 | 42 | 0 | 58 | 19 | 2 | 1 | 1 | 2 |
| dak-lak | 164 | 116 | 4 | 46 | 0 | 46 | 19 | 1 | 4 | 4 | 1 |
| vinh-long | 160 | 103 | 4 | 58 | 0 | 34 | 7 | 0 | 0 | 5 | 0 |
| hue | 176 | 99 | 5 | 34 | 0 | 41 | 19 | 0 | 0 | 3 | 2 |
| ninh-binh | 104 | 93 | 8 | 39 | 0 | 19 | 37 | 1 | 1 | 0 | 0 |
| gia-lai | 112 | 91 | 7 | 46 | 0 | 22 | 22 | 0 | 3 | 3 | 0 |
| quang-ngai | 126 | 82 | 1 | 59 | 0 | 13 | 4 | 2 | 2 | 2 | 0 |
| thai-nguyen | 92 | 77 | 4 | 30 | 0 | 11 | 34 | 1 | 0 | 1 | 0 |
| nghe-an | 123 | 74 | 1 | 34 | 0 | 6 | 25 | 5 | 1 | 2 | 1 |
| hung-yen | 201 | 73 | 3 | 42 | 0 | 8 | 22 | 1 | 0 | 0 | 0 |
| lao-cai | 77 | 66 | 0 | 29 | 0 | 9 | 26 | 1 | 2 | 2 | 2 |
| thanh-hoa | 124 | 55 | 6 | 24 | 0 | 10 | 20 | 0 | 0 | 3 | 0 |
| ca-mau | 63 | 54 | 2 | 30 | 0 | 15 | 5 | 1 | 1 | 7 | 0 |
| quang-tri | 88 | 46 | 4 | 29 | 0 | 5 | 8 | 1 | 0 | 3 | 0 |
| tuyen-quang | 57 | 38 | 0 | 8 | 0 | 8 | 21 | 1 | 1 | 0 | 0 |
| lang-son | 46 | 38 | 1 | 8 | 0 | 2 | 28 | 0 | 0 | 0 | 0 |
| ha-tinh | 99 | 37 | 0 | 10 | 0 | 1 | 26 | 2 | 0 | 0 | 0 |
| son-la | 24 | 22 | 0 | 6 | 0 | 1 | 14 | 0 | 0 | 0 | 1 |
| cao-bang | 20 | 17 | 1 | 3 | 0 | 1 | 13 | 0 | 0 | 0 | 0 |
| dien-bien | 8 | 6 | 1 | 5 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| lai-chau | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
