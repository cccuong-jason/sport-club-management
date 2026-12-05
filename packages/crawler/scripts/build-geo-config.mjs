#!/usr/bin/env node
/*
 * Rebuilds config/vietnam-boundary.json and the province entries of config/areas.json from
 * public data downloaded by hand (no network access here):
 *
 *   --ne0  ne_10m_admin_0_countries.geojson        Natural Earth 1:10m, public domain
 *   --ne1  ne_10m_admin_1_states_provinces.geojson Natural Earth 1:10m, public domain
 *   --wd-provinces  wikidata-provinces.json         Wikidata SPARQL (CC0): ISO 3166-2 VN-xx labels
 *   --wd-districts  wikidata-districts.json         Wikidata SPARQL (CC0): district-level units
 *
 * Usage: node scripts/build-geo-config.mjs --ne0 a --ne1 b --wd-provinces c --wd-districts d
 * The SPARQL queries are in docs/adr (crawler Vietnam scope ADR). District areas already in
 * areas.json (kind "district") are kept as they are; provinces are rewritten.
 *
 * Provinces follow Resolution 202/2025/QH15 (12 June 2025, in force 1 July 2025): 34
 * provincial-level units, 11 unchanged and 23 formed by merging 52 former ones. A new
 * province's bounding box is the union of its former provinces' boxes.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    ne0: { type: 'string' },
    ne1: { type: 'string' },
    'wd-provinces': { type: 'string' },
    'wd-districts': { type: 'string' },
  },
})
for (const k of ['ne0', 'ne1', 'wd-provinces', 'wd-districts']) {
  if (!args[k]) throw new Error(`--${k} is required`)
}
const CONFIG = new URL('../config/', import.meta.url)

/**
 * The 34 units. `iso` lists the former provinces (ISO 3166-2 codes before the merger); the
 * first one gives the new unit its name. VN-15 (Ha Tay) was merged into Hanoi in 2008 and
 * still appears on some Wikidata districts. Cell sizes are for Places-style grid searches.
 */
const PROVINCES = [
  { id: 'ha-noi', en: 'Hanoi', kind: 'city', iso: ['VN-HN', 'VN-15'], cellSizeKm: 3 },
  { id: 'hue', en: 'Hue', kind: 'city', iso: ['VN-26'], cellSizeKm: 5 },
  { id: 'lai-chau', en: 'Lai Chau', kind: 'province', iso: ['VN-01'], cellSizeKm: 10 },
  { id: 'dien-bien', en: 'Dien Bien', kind: 'province', iso: ['VN-71'], cellSizeKm: 10 },
  { id: 'son-la', en: 'Son La', kind: 'province', iso: ['VN-05'], cellSizeKm: 10 },
  { id: 'lang-son', en: 'Lang Son', kind: 'province', iso: ['VN-09'], cellSizeKm: 8 },
  { id: 'quang-ninh', en: 'Quang Ninh', kind: 'province', iso: ['VN-13'], cellSizeKm: 6 },
  { id: 'thanh-hoa', en: 'Thanh Hoa', kind: 'province', iso: ['VN-21'], cellSizeKm: 6 },
  { id: 'nghe-an', en: 'Nghe An', kind: 'province', iso: ['VN-22'], cellSizeKm: 8 },
  { id: 'ha-tinh', en: 'Ha Tinh', kind: 'province', iso: ['VN-23'], cellSizeKm: 6 },
  { id: 'cao-bang', en: 'Cao Bang', kind: 'province', iso: ['VN-04'], cellSizeKm: 10 },
  {
    id: 'tuyen-quang',
    en: 'Tuyen Quang',
    kind: 'province',
    iso: ['VN-07', 'VN-03'],
    cellSizeKm: 10,
  },
  { id: 'lao-cai', en: 'Lao Cai', kind: 'province', iso: ['VN-02', 'VN-06'], cellSizeKm: 10 },
  {
    id: 'thai-nguyen',
    en: 'Thai Nguyen',
    kind: 'province',
    iso: ['VN-69', 'VN-53'],
    cellSizeKm: 6,
  },
  {
    id: 'phu-tho',
    en: 'Phu Tho',
    kind: 'province',
    iso: ['VN-68', 'VN-70', 'VN-14'],
    cellSizeKm: 6,
  },
  { id: 'bac-ninh', en: 'Bac Ninh', kind: 'province', iso: ['VN-56', 'VN-54'], cellSizeKm: 5 },
  { id: 'hung-yen', en: 'Hung Yen', kind: 'province', iso: ['VN-66', 'VN-20'], cellSizeKm: 5 },
  { id: 'hai-phong', en: 'Hai Phong', kind: 'city', iso: ['VN-HP', 'VN-61'], cellSizeKm: 4 },
  {
    id: 'ninh-binh',
    en: 'Ninh Binh',
    kind: 'province',
    iso: ['VN-18', 'VN-63', 'VN-67'],
    cellSizeKm: 5,
  },
  { id: 'quang-tri', en: 'Quang Tri', kind: 'province', iso: ['VN-25', 'VN-24'], cellSizeKm: 8 },
  { id: 'da-nang', en: 'Da Nang', kind: 'city', iso: ['VN-DN', 'VN-27'], cellSizeKm: 4 },
  { id: 'quang-ngai', en: 'Quang Ngai', kind: 'province', iso: ['VN-29', 'VN-28'], cellSizeKm: 8 },
  { id: 'gia-lai', en: 'Gia Lai', kind: 'province', iso: ['VN-30', 'VN-31'], cellSizeKm: 8 },
  { id: 'khanh-hoa', en: 'Khanh Hoa', kind: 'province', iso: ['VN-34', 'VN-36'], cellSizeKm: 6 },
  {
    id: 'lam-dong',
    en: 'Lam Dong',
    kind: 'province',
    iso: ['VN-35', 'VN-72', 'VN-40'],
    cellSizeKm: 8,
  },
  { id: 'dak-lak', en: 'Dak Lak', kind: 'province', iso: ['VN-33', 'VN-32'], cellSizeKm: 8 },
  {
    id: 'ho-chi-minh-city',
    en: 'Ho Chi Minh City',
    kind: 'city',
    iso: ['VN-SG', 'VN-57', 'VN-43'],
    cellSizeKm: 3,
  },
  { id: 'dong-nai', en: 'Dong Nai', kind: 'province', iso: ['VN-39', 'VN-58'], cellSizeKm: 6 },
  { id: 'tay-ninh', en: 'Tay Ninh', kind: 'province', iso: ['VN-37', 'VN-41'], cellSizeKm: 6 },
  { id: 'can-tho', en: 'Can Tho', kind: 'city', iso: ['VN-CT', 'VN-52', 'VN-73'], cellSizeKm: 5 },
  {
    id: 'vinh-long',
    en: 'Vinh Long',
    kind: 'province',
    iso: ['VN-49', 'VN-50', 'VN-51'],
    cellSizeKm: 5,
  },
  { id: 'dong-thap', en: 'Dong Thap', kind: 'province', iso: ['VN-45', 'VN-46'], cellSizeKm: 5 },
  { id: 'ca-mau', en: 'Ca Mau', kind: 'province', iso: ['VN-59', 'VN-55'], cellSizeKm: 6 },
  { id: 'an-giang', en: 'An Giang', kind: 'province', iso: ['VN-44', 'VN-47'], cellSizeKm: 6 },
]

/** District areas kept from earlier configs: their parent and the localities they cover (English labels). */
const DISTRICT_LOCALITIES = {
  'hcmc-district-7': ['District 7'],
  'hcmc-tan-binh': ['Tan Binh'],
  'hcmc-thu-duc': ['Thu Duc', 'District 2', 'District 9'],
  hcmc: [
    'District 1',
    'District 3',
    'District 4',
    'District 5',
    'District 10',
    'Phu Nhuan',
    'Binh Thanh',
  ],
  'hanoi-cau-giay': ['Cau Giay'],
  'hanoi-dong-da': ['Dong Da'],
}
const DISTRICT_PARENT = {
  'hcmc-district-7': 'ho-chi-minh-city',
  'hcmc-tan-binh': 'ho-chi-minh-city',
  'hcmc-thu-duc': 'ho-chi-minh-city',
  hcmc: 'ho-chi-minh-city',
  'hanoi-cau-giay': 'ha-noi',
  'hanoi-dong-da': 'ha-noi',
}

const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0110\u0111]/g, 'd')
    .toLowerCase()
    .trim()

/** JSON with every non-ASCII character escaped: the repo keeps Vietnamese letters out of files (ADR 0013). */
const asciiJson = (v, indent) =>
  JSON.stringify(v, null, indent).replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

const round = (n) => Math.round(n * 1e4) / 1e4

// ---- country outline -------------------------------------------------------------------

/** Perpendicular distance (degrees, planar; fine at this scale) from p to segment ab. */
function segDist(p, a, b) {
  const [px, py] = p
  const [ax, ay] = a
  const [bx, by] = b
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function douglasPeucker(points, tol) {
  if (points.length < 3) return points
  let max = 0
  let at = 0
  for (let i = 1; i < points.length - 1; i++) {
    const d = segDist(points[i], points[0], points[points.length - 1])
    if (d > max) {
      max = d
      at = i
    }
  }
  if (max <= tol) return [points[0], points[points.length - 1]]
  const left = douglasPeucker(points.slice(0, at + 1), tol)
  const right = douglasPeucker(points.slice(at), tol)
  return [...left.slice(0, -1), ...right]
}

/** Simplifies a closed ring by splitting it at the vertex farthest from its start. */
function simplifyRing(ring, tol) {
  const open = ring.slice(0, -1)
  let far = 0
  let max = 0
  open.forEach((p, i) => {
    const d = Math.hypot(p[0] - open[0][0], p[1] - open[0][1])
    if (d > max) {
      max = d
      far = i
    }
  })
  const a = douglasPeucker(open.slice(0, far + 1), tol)
  const b = douglasPeucker([...open.slice(far), open[0]], tol)
  const out = [...a.slice(0, -1), ...b.slice(0, -1)]
  return out.length >= 3 ? out : open
}

const TOLERANCE_DEG = 0.005
const ne0 = JSON.parse(readFileSync(args.ne0, 'utf8'))
const vnm = ne0.features.find((f) => f.properties.ADM0_A3 === 'VNM')
if (!vnm) throw new Error('VNM not found in admin 0 file')
const polygons = vnm.geometry.coordinates.map((poly) =>
  simplifyRing(poly[0], TOLERANCE_DEG).map(([lng, lat]) => [round(lat), round(lng)]),
)

const boundary = {
  $comment: [
    'Vietnam outline for the crawler scope gate (packages/crawler/src/vietnam.ts). Points are [lat, lng].',
    'polygons: Natural Earth 1:10m Admin 0 countries (VNM), version 5.x from github.com/nvkelso/natural-earth-vector, public domain;',
    `outer rings simplified with Douglas-Peucker at ${TOLERANCE_DEG} degrees (about 550 m). Rebuild: scripts/build-geo-config.mjs.`,
    'islands: inhabited islands that the 1:10m outline omits, as circles (approximate centres from public maps).',
    'archipelagos: Hoang Sa (Paracel) and Truong Sa (Spratly) as boxes; Vietnam administers them as units of Da Nang and Khanh Hoa.',
    'toleranceKm: points this close to an outline count as inside (coastal venues, simplification error).',
  ].join(' '),
  toleranceKm: 1.5,
  polygons,
  islands: [
    { name: 'Ly Son', lat: 15.385, lng: 109.115, radiusKm: 6 },
    { name: 'Bach Long Vi', lat: 20.135, lng: 107.725, radiusKm: 4 },
    { name: 'Tho Chu', lat: 9.29, lng: 103.475, radiusKm: 6 },
    { name: 'Nam Du', lat: 9.68, lng: 104.36, radiusKm: 8 },
    { name: 'Hon Son', lat: 9.81, lng: 104.63, radiusKm: 5 },
    { name: 'Cu Lao Cham', lat: 15.95, lng: 108.515, radiusKm: 5 },
    { name: 'Con Co', lat: 17.16, lng: 107.34, radiusKm: 3 },
    { name: 'Co To', lat: 20.985, lng: 107.77, radiusKm: 6 },
    { name: 'Hon Khoai', lat: 8.43, lng: 104.83, radiusKm: 4 },
  ],
  archipelagos: [
    { name: 'Hoang Sa', bbox: { south: 15.6, west: 111.0, north: 17.2, east: 112.9 } },
    { name: 'Truong Sa', bbox: { south: 7.3, west: 111.4, north: 11.6, east: 116.0 } },
  ],
}
writeFileSync(new URL('vietnam-boundary.json', CONFIG), `${asciiJson(boundary)}\n`)

// ---- provinces ------------------------------------------------------------------------

const ne1 = JSON.parse(readFileSync(args.ne1, 'utf8'))
const boxes = new Map()
for (const f of ne1.features) {
  if (f.properties.adm0_a3 !== 'VNM') continue
  const polys =
    f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]
  let [south, west, north, east] = [90, 180, -90, -180]
  for (const poly of polys) {
    for (const [lng, lat] of poly[0]) {
      south = Math.min(south, lat)
      north = Math.max(north, lat)
      west = Math.min(west, lng)
      east = Math.max(east, lng)
    }
  }
  boxes.set(f.properties.iso_3166_2, { south, west, north, east })
}

const label = (b, lang) => b[lang]?.value ?? null
const wdProvinces = new Map(
  JSON.parse(readFileSync(args['wd-provinces'], 'utf8')).results.bindings.map((b) => [
    b.iso.value,
    label(b, 'vi'),
  ]),
)

/** "Thanh pho X", "Thi xa X", "Huyen X" -> "X"; "Quan 7" stays (a number needs its word). */
function localityName(vi) {
  const words = vi.split(/\s+/)
  const lead = fold(words.slice(0, 2).join(' '))
  if (lead === 'thanh pho' || lead === 'thi xa') return words.slice(2).join(' ')
  if (fold(words[0]) === 'huyen') return words.slice(1).join(' ')
  return vi
}

const districts = new Map() // province id -> Map(folded -> { vi, en })
const isoToProvince = new Map(PROVINCES.flatMap((p) => p.iso.map((i) => [i, p.id])))
const seenItems = new Set()
for (const b of JSON.parse(readFileSync(args['wd-districts'], 'utf8')).results.bindings) {
  const pid = isoToProvince.get(b.iso.value)
  const vi = label(b, 'vi')
  if (!pid || !vi || !b.coord) continue
  const key = `${b.item.value}:${pid}`
  if (seenItems.has(key)) continue
  seenItems.add(key)
  const name = localityName(vi)
  const m = districts.get(pid) ?? new Map()
  if (!m.has(fold(name))) m.set(fold(name), { vi: name, en: fold(label(b, 'en') ?? '') })
  districts.set(pid, m)
}

const old = JSON.parse(readFileSync(new URL('areas.json', CONFIG), 'utf8'))
const provinceAreas = PROVINCES.map((p) => {
  const bs = p.iso.filter((i) => boxes.has(i)).map((i) => boxes.get(i))
  const bbox = {
    south: round(Math.min(...bs.map((b) => b.south))),
    west: round(Math.min(...bs.map((b) => b.west))),
    north: round(Math.max(...bs.map((b) => b.north))),
    east: round(Math.max(...bs.map((b) => b.east))),
  }
  const name = wdProvinces.get(p.iso[0])
  if (!name) throw new Error(`No Wikidata label for ${p.iso[0]}`)
  const localities = [...(districts.get(p.id)?.values() ?? [])]
    .map((d) => d.vi)
    .sort((a, b) => fold(a).localeCompare(fold(b)))
  return {
    id: p.id,
    name,
    nameEn: p.en,
    kind: p.kind,
    province: null,
    legacyProvinces: p.iso
      .filter((i) => i !== 'VN-15' || p.id === 'ha-noi')
      .map((i) => wdProvinces.get(i))
      .filter(Boolean),
    approximate: true,
    bbox,
    cellSizeKm: p.cellSizeKm,
    recrawl: {},
    seeds: [],
    localities,
  }
})

const districtAreas = old.areas
  .filter((a) => !PROVINCES.some((p) => p.id === a.id) && (a.kind ?? 'district') === 'district')
  .map((a) => {
    const parent = DISTRICT_PARENT[a.id] ?? a.province ?? null
    const wanted = (DISTRICT_LOCALITIES[a.id] ?? []).map(fold)
    const pool = [...(districts.get(parent)?.values() ?? [])]
    const localities = wanted
      .map((w) => pool.find((d) => d.en === w || fold(d.vi) === w)?.vi)
      .filter(Boolean)
    return { ...a, kind: 'district', province: parent, localities }
  })

const areas = {
  $comment: [
    'Crawl areas. Provinces: the 34 provincial-level units after Resolution 202/2025/QH15 (in force 1 July 2025),',
    'generated by scripts/build-geo-config.mjs. bbox = union of the former provinces boxes from Natural Earth 1:10m',
    'admin 1 (public domain), so it is approximate; cells outside Vietnam are dropped by the scope gate.',
    'legacyProvinces: the former provinces (Wikidata labels, CC0), still used in addresses.',
    'localities: district-level names before the July 2025 reform (Wikidata, CC0), used only as search input.',
    'District areas (kind district) are small hand-drawn boxes for trial runs. cellSizeKm sizes grid cells',
    '(a source may override it in config/sources.json).',
  ].join(' '),
  areas: [...provinceAreas, ...districtAreas],
}
writeFileSync(new URL('areas.json', CONFIG), `${asciiJson(areas, 2)}\n`)
console.log(
  `boundary: ${polygons.length} rings, ${polygons.reduce((n, r) => n + r.length, 0)} points; ` +
    `areas: ${provinceAreas.length} provinces (${provinceAreas.reduce((n, a) => n + a.localities.length, 0)} localities), ${districtAreas.length} districts`,
)
