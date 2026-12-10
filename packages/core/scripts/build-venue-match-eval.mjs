#!/usr/bin/env node
/*
 * Builds the labelled evaluation set for venue entity resolution (ADR 0037):
 * test/fixtures/venue-match-eval.json. Deterministic (seeded); run again after changing it:
 *
 *   node packages/core/scripts/build-venue-match-eval.mjs
 *
 * The pairs are synthetic but follow what the crawler sees in real sources: one pitch named
 * differently by OSM, a directory, a "top 10" article and its Facebook page; directory
 * listings without a pin; pins geocoded only to a ward; numbered sibling pitches next to each
 * other with one owner's phone; neighbours with similar names; chains with one hotline;
 * generic names ("San bong mini"); popular names in other cities. Phone numbers are random,
 * never real ones.
 *
 * Vietnamese words are written in Telex (the common keyboard input method: "Hoangf" -> the
 * word with a grave accent) and converted here, so this file stays ASCII (ADR 0013). The
 * fixture escapes every non-ASCII character.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// ---------------------------------------------------------------------------------------------
// Telex to Unicode

const TONES = { s: 0x301, f: 0x300, r: 0x309, x: 0x303, j: 0x323 }
// Built from code points (no Vietnamese letters in source files): a with breve and circumflex,
// e and o with circumflex, o and u with horn.
const MODIFIED_LETTERS = String.fromCodePoint(0x103, 0xe2, 0xea, 0xf4, 0x1a1, 0x1b0)
const D_SMALL = new RegExp(String.fromCodePoint(0x111), 'g')
const D_CAPITAL = new RegExp(String.fromCodePoint(0x110), 'g')
const MODIFIED = new RegExp(`[${MODIFIED_LETTERS}]`, 'i')
const VOWEL = new RegExp(`[aeiouy${MODIFIED_LETTERS}]`, 'i')
const PAIRS = [
  ['dd', 0x111],
  ['DD', 0x110],
  ['Dd', 0x110],
  ['aa', 0xe2],
  ['Aa', 0xc2],
  ['AA', 0xc2],
  ['aw', 0x103],
  ['Aw', 0x102],
  ['ee', 0xea],
  ['Ee', 0xca],
  ['EE', 0xca],
  ['oo', 0xf4],
  ['Oo', 0xd4],
  ['OO', 0xd4],
  ['ow', 0x1a1],
  ['Ow', 0x1a0],
  ['uw', 0x1b0],
  ['Uw', 0x1af],
]

function telexWord(word) {
  let w = word
  let tone = null
  const last = w.at(-1)
  if (w.length > 1 && last in TONES && VOWEL.test(w.slice(0, -1))) {
    tone = TONES[last]
    w = w.slice(0, -1)
  }
  for (const [from, cp] of PAIRS) w = w.split(from).join(String.fromCodePoint(cp))
  if (tone === null) return w.normalize('NFC')
  const chars = [...w]
  const lower = w.toLowerCase()
  // "qu" and "gi" before a vowel: the u / i is part of the consonant.
  let start = 0
  if (/^qu/.test(lower) || (/^gi/.test(lower) && VOWEL.test(lower[2] ?? ''))) start = 2
  const vowels = []
  for (let i = start; i < chars.length; i++) if (VOWEL.test(chars[i])) vowels.push(i)
  if (vowels.length === 0)
    for (let i = 0; i < chars.length; i++) if (VOWEL.test(chars[i])) vowels.push(i)
  let at = vowels.at(-1)
  const modified = vowels.filter((i) => MODIFIED.test(chars[i]))
  if (modified.length > 0) at = modified.at(-1)
  else if (vowels.length >= 2 && vowels.at(-1) === chars.length - 1) at = vowels.at(-2)
  chars[at] = chars[at] + String.fromCodePoint(tone)
  return chars.join('').normalize('NFC')
}

/** Converts a Telex phrase word by word. */
const vi = (s) => s.split(' ').map(telexWord).join(' ')

// ---------------------------------------------------------------------------------------------
// Seeded randomness

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(20261209)
const pick = (xs) => xs[Math.floor(rnd() * xs.length)]
const chance = (p) => rnd() < p
const between = (lo, hi) => lo + rnd() * (hi - lo)
const int = (lo, hi) => Math.floor(between(lo, hi + 1))

// ---------------------------------------------------------------------------------------------
// Vocabulary (Telex)

const FIRST = [
  'Hoangf',
  'Thanhf',
  'Phuwowng',
  'Binhf',
  'Hungf',
  'Sao',
  'Gia',
  'Baor',
  'Kim',
  'Ngocj',
  'Hoaf',
  'Thieen',
  'DDaij',
  'Vieetj',
  'Minh',
  'Hair',
  'Hoongf',
  'Truwowngf',
  'Lam',
  'Taan',
  'Phuf',
  'Thawng',
  'Roongf',
  'Mawtj',
  'Ngooi',
  'Caauf',
  'Soong',
  'Anhs',
  'Tuaans',
  'Quang',
]
const SECOND = [
  'Long',
  'Coong',
  'Nam',
  'Minh',
  'Thinhj',
  'Mai',
  'Huy',
  'Ngaan',
  'Lan',
  'Trangf',
  'Binhf',
  'Truwowngf',
  'Phats',
  'DDatj',
  'Khang',
  'AAu',
  'Sown',
  'Tieens',
  'DDoong',
  'Vangf',
  'Hungf',
  'Duwowng',
  'Kieetj',
  'Phong',
  'Anh',
  'Thangws',
  'Lowij',
  'Vinh',
  'Haf',
  'Linh',
]
const ENGLISH_NAMES = [
  'Galaxy',
  'Victory',
  'Champion',
  'Rainbow',
  'Sunrise',
  'Diamond',
  'Golden Star',
  'Phoenix',
  'Olympic',
  'Dragon',
  'Eagle',
  'Riverside',
  'Lotus',
  'Saigon Pearl',
  'Green Field',
  'Blue Sky',
]
const GENERIC_PREFIX = [
  'Saan bongs ddas mini',
  'Saan bongs',
  'Saan bongs ddas',
  'Saan cor nhaan taoj',
  'Cumj saan bongs',
  'Trung taam theer thao',
  'Khu theer thao',
  'SB',
]
const ENGLISH_SUFFIX = ['Football', 'Arena', 'Sports', 'Stadium', 'Soccer', 'Football Pitch']
const GENERIC_ONLY = [
  'Saan bongs mini',
  'Saan bongs ddas',
  'Saan cor nhaan taoj',
  'Saan bongs ddas mini',
  'Saan 7 nguwowif',
  'Mini Football',
  'Saan bongs',
]

const CITIES = [
  {
    id: 'hcm',
    name: 'TP.HCM',
    lat: 10.78,
    lng: 106.69,
    districts: ['7', '10', 'Gof Vaaps', 'Binhf Thanhj', 'Taan Binhf', 'Thur DDuwcs'],
  },
  {
    id: 'hn',
    name: 'Haf Nooij',
    lat: 21.03,
    lng: 105.84,
    districts: ['Caauf Giaays', 'DDoongs DDa', 'Haf DDoong', 'Long Bieen', 'Thanh Xuaan'],
  },
  {
    id: 'dn',
    name: 'DDaf Nawxng',
    lat: 16.05,
    lng: 108.2,
    districts: ['Hair Chaau', 'Sown Traf', 'Thanh Khee'],
  },
  {
    id: 'ct',
    name: 'Caanf Thow',
    lat: 10.03,
    lng: 105.77,
    districts: ['Ninh Kieeuf', 'Binhf Thuyr'],
  },
  {
    id: 'hp',
    name: 'Hair Phongf',
    lat: 20.85,
    lng: 106.68,
    districts: ['Lee Chaan', 'Ngoo Quyeenf'],
  },
  { id: 'bh', name: 'DDoongf Nai', lat: 10.95, lng: 106.82, districts: ['Bieen Hoaf'] },
  { id: 'nt', name: 'Khanhs Hoaf', lat: 12.24, lng: 109.19, districts: ['Nha Trang'] },
  { id: 'hue', name: 'Huees', lat: 16.46, lng: 107.59, districts: ['Thuaanj Hoaf'] },
]
const WARDS = [
  'Taan Phong',
  'Taan Huwng',
  'Phus Myx',
  'Linh Trung',
  'Hieepj Phus',
  'Dichj Voongj',
  'Mai Dichj',
  'Hoaf Cuwowngf',
  'An Hair',
  'Thawngs Lowij',
  'Phus Lowij',
  'Taan Kieengr',
  'Binhf Thoj',
  'Xuaan Khanhs',
  'Taan Myx',
  'An Khanhs',
  'Truwowngf Thoj',
  'Phus Thuaanj',
  'Kieenr An',
]
const STREETS = [
  'Nguyeenx Vawn Linh',
  'Lee Lowij',
  'Hoangf Dieeuj',
  'Traanf Hungf DDaoj',
  'Phamj Vawn DDoongf',
  'Vox Vawn Kieetj',
  'Caachs Mangj Thangs Tams',
  'Xa looj Haf Nooij',
  'Taan Myx',
  'Nguyeenx Traix',
  'Lee Vawn Vieetj',
  'Phamj Hungf',
  'Traanf Duy Hungf',
  'Hoangf Quoocs Vieetj',
  'Ngoo Quyeenf',
]
const MOBILE_PREFIXES = [
  '090',
  '091',
  '093',
  '094',
  '096',
  '097',
  '098',
  '032',
  '033',
  '034',
  '035',
  '036',
  '037',
  '038',
  '039',
  '070',
  '076',
  '077',
  '078',
  '079',
  '081',
  '082',
  '083',
  '084',
  '085',
  '086',
  '088',
  '089',
]
const DIRECTORIES = ['thegioithethao.vn', 'datsan247.com', 'alobo.vn']

// ---------------------------------------------------------------------------------------------
// Builders

let seq = 0
const nextId = () => `v${String(++seq).padStart(4, '0')}`

function phone() {
  return `${pick(MOBILE_PREFIXES)}${String(int(0, 9_999_999)).padStart(7, '0')}`
}
/** One number written the ways sources write it. */
function formatPhone(p) {
  const d = p.slice(1)
  return pick([
    p,
    `${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6)}`,
    `+84${d}`,
    `${p.slice(0, 4)}.${p.slice(4, 7)}.${p.slice(7)}`,
    `84 ${d}`,
    `(+84) ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`,
  ])
}

const M_PER_DEG = 111_195
function offset(p, meters, bearing = between(0, 2 * Math.PI)) {
  const dLat = (meters * Math.cos(bearing)) / M_PER_DEG
  const dLng = (meters * Math.sin(bearing)) / (M_PER_DEG * Math.cos((p.lat * Math.PI) / 180))
  return { lat: +(p.lat + dLat).toFixed(6), lng: +(p.lng + dLng).toFixed(6) }
}
const cityPoint = (city) => offset(city, between(200, 9000))
const pin = (p, accuracyM = pick([null, 15, 50])) => ({ lat: p.lat, lng: p.lng, accuracyM })
const geocodedPin = (p, level, accuracyM) => ({
  lat: p.lat,
  lng: p.lng,
  accuracyM,
  method: 'geocode',
  level,
})

function address(city, ward, style = int(0, 3)) {
  const no = `${int(1, 450)}${chance(0.2) ? `/${int(1, 40)}` : ''}`
  const street = vi(pick(STREETS))
  const w = vi(ward)
  const district = vi(pick(city.districts))
  const prov = vi(city.name)
  switch (style) {
    case 0:
      return `${no} ${street}, P. ${w}, Q. ${district}, ${prov}`
    case 1:
      return `${no} ${street}, ${vi('Phuwowngf')} ${w}, ${prov}`
    case 2:
      return `${no} ${street}, ${w}, ${prov}`
    default:
      return `${vi('Soos')} ${no} ${street}, ${vi('Phuwowngf')} ${w}, ${vi('Quaanj')} ${district}`
  }
}

function pitchTypes() {
  return pick([['5'], ['7'], ['5', '7'], ['7', '11'], ['5', '7', '11'], ['11']])
}

function fold(s) {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(D_SMALL, 'd')
    .replace(D_CAPITAL, 'D')
}

function typo(s) {
  const words = s.split(' ')
  const i = words.findIndex((w) => w.length >= 4)
  if (i < 0) return s
  const w = [...words[i]]
  const j = int(1, w.length - 2)
  ;[w[j], w[j + 1]] = [w[j + 1], w[j]]
  words[i] = w.join('')
  return words.join(' ')
}

/** A distinctive name: two Vietnamese words, or an English brand-like one. */
function baseName() {
  return chance(0.8) ? vi(`${pick(FIRST)} ${pick(SECOND)}`) : pick(ENGLISH_NAMES)
}

/** How another source writes the same venue's name. */
function nameVariant(base, mode = int(0, 7)) {
  switch (mode) {
    case 0:
      return `${vi(pick(GENERIC_PREFIX))} ${base}`
    case 1:
      return `${base} ${pick(ENGLISH_SUFFIX)}`
    case 2:
      return `${vi(pick(GENERIC_PREFIX))} ${base}`.toUpperCase()
    case 3:
      return fold(`${vi(pick(GENERIC_PREFIX))} ${base}`)
    case 4:
      return `${vi(pick(GENERIC_PREFIX))} ${base} - ${vi('Quaanj')} ${int(1, 12)}`
    case 5:
      return base
    case 6:
      return `${base} ${vi('Saan bongs')}`
    default:
      return fold(base).toLowerCase()
  }
}

function source(kind) {
  switch (kind) {
    case 'osm':
      return `osm:node/${int(1e8, 9e9)}`
    case 'google':
      return `google_places:ChIJ${int(1e6, 9e6)}`
    case 'directory':
      return `directory_site:${pick(DIRECTORIES)}`
    case 'toplist':
      return 'web_page:toplist.vn'
    default:
      return `facebook_page:facebook.com/page${int(1, 1e6)}`
  }
}

function entity(fields) {
  return {
    id: nextId(),
    names: fields.names,
    phones: fields.phones ?? [],
    location: fields.location ?? null,
    pitchTypes: fields.pitchTypes ?? [],
    addresses: fields.addresses ?? [],
    websites: fields.websites ?? [],
    sourceFamilies: fields.sourceFamilies ?? [],
    // Only on the scenarios added with ADR 0048, so earlier pairs stay byte for byte.
    ...(fields.pitchCounts ? { pitchCounts: fields.pitchCounts } : {}),
  }
}

/** A directory address geocoded to its ward (coarse) or its street (precise enough). */
function directoryPin(at, coarse) {
  return coarse
    ? geocodedPin(offset(at, between(100, 900)), 'ward', int(900, 1800))
    : geocodedPin(offset(at, between(20, 220)), 'street', int(80, 250))
}

const slugOf = (s) =>
  fold(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')

// ---------------------------------------------------------------------------------------------
// Scenarios. Each returns [a, b]; the label is the category's.

const scenarios = {
  /** One pitch, two sources, different names; pins a few dozen metres apart. */
  same_named_differently: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ward = pick(WARDS)
    const ph = phone()
    const pt = pitchTypes()
    const a = entity({
      names: [nameVariant(base)],
      phones: chance(0.85) ? [formatPhone(ph)] : [],
      location: pin(at),
      pitchTypes: pt,
      addresses: chance(0.7) ? [address(city, ward)] : [],
      sourceFamilies: [source('osm')],
    })
    const b = entity({
      names: [nameVariant(base)],
      phones: chance(0.55) ? [formatPhone(ph)] : chance(0.3) ? [] : [phone()],
      location: pin(offset(at, between(0, 70))),
      pitchTypes: chance(0.7) ? pt : chance(0.5) ? [] : pitchTypes(),
      addresses: chance(0.6) ? [address(city, ward)] : [],
      sourceFamilies: [source(pick(['directory', 'toplist', 'facebook', 'google']))],
    })
    return [a, b]
  },
  /** A directory listing without a pin; the phone is the link. */
  same_without_pin: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ward = pick(WARDS)
    const ph = phone()
    return [
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(ph)],
        location: pin(at),
        pitchTypes: pitchTypes(),
        addresses: [address(city, ward)],
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(ph)],
        location: null,
        addresses: chance(0.8) ? [address(city, ward)] : [],
        sourceFamilies: [source('directory')],
      }),
    ]
  },
  /** One side was geocoded from its address to the ward only (a centroid hundreds of metres off). */
  same_coarse_geocode: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ward = pick(WARDS)
    const ph = phone()
    const shared = chance(0.5)
    return [
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(ph)],
        location: pin(at),
        addresses: [address(city, ward)],
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(base)],
        phones: shared ? [formatPhone(ph)] : [],
        location: geocodedPin(offset(at, between(300, 1400)), 'ward', int(900, 1800)),
        addresses: [address(city, ward)],
        sourceFamilies: [source('directory')],
      }),
    ]
  },
  /** Abbreviations, missing accents and typos ("SB Thong Nhat"). */
  same_abbreviated_or_typo: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ph = phone()
    return [
      entity({
        names: [`${vi('Saan bongs')} ${base}`],
        phones: chance(0.5) ? [formatPhone(ph)] : [],
        location: pin(at),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [chance(0.5) ? `SB ${fold(base)}` : typo(fold(base))],
        phones: chance(0.4) ? [formatPhone(ph)] : [],
        location: pin(offset(at, between(0, 100))),
        sourceFamilies: [source(pick(['facebook', 'toplist']))],
      }),
    ]
  },
  /** A directory put its pin a few hundred metres off; same name and phone. */
  same_bad_pin: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ph = phone()
    return [
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(ph)],
        location: pin(at),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(ph)],
        location: pin(offset(at, between(150, 380)), null),
        sourceFamilies: [source('directory')],
      }),
    ]
  },
  /** A new owner renamed the pitch and changed the number: same spot, nothing else in common. */
  same_renamed_by_new_owner: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    return [
      entity({
        names: [nameVariant(baseName())],
        phones: [formatPhone(phone())],
        location: pin(at),
        pitchTypes: ['5', '7'],
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(baseName())],
        phones: [formatPhone(phone())],
        location: pin(offset(at, between(0, 25))),
        pitchTypes: ['5', '7'],
        sourceFamilies: [source('facebook')],
      }),
    ]
  },
  /** Numbered siblings of one complex ("A1"/"A2", "X"/"X 2"), next to each other, one owner. */
  different_numbered_siblings: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ph = phone()
    const [n1, n2] = pick([
      [`${base} 1`, `${base} 2`],
      [`${base} 2`, `${base} 3`],
      [base, `${base} 2`],
      [`${base} A1`, `${base} A2`],
      [`${base} ${vi('Cows sowr')} 1`, `${base} ${vi('Cows sowr')} 2`],
    ])
    const owner = chance(0.6)
    return [
      entity({
        names: [nameVariant(n1, pick([0, 1, 5]))],
        phones: [formatPhone(ph)],
        location: pin(at),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(n2, pick([0, 1, 5]))],
        phones: owner ? [formatPhone(ph)] : [formatPhone(phone())],
        location: pin(offset(at, between(15, 150))),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source(pick(['osm', 'directory']))],
      }),
    ]
  },
  /** Different pitches near each other whose names differ by one word ("Hoang Long"/"Hoang Lan"). */
  different_similar_neighbours: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const first = pick(FIRST)
    let s1 = pick(SECOND)
    let s2 = pick(SECOND)
    while (s2 === s1) s2 = pick(SECOND)
    if (chance(0.3)) [s1, s2] = [s2, s1]
    return [
      entity({
        names: [nameVariant(vi(`${first} ${s1}`), pick([0, 5, 1]))],
        phones: chance(0.8) ? [formatPhone(phone())] : [],
        location: pin(at),
        pitchTypes: pitchTypes(),
        addresses: chance(0.5) ? [address(city, pick(WARDS))] : [],
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(vi(`${first} ${s2}`), pick([0, 5, 1]))],
        phones: chance(0.8) ? [formatPhone(phone())] : [],
        location: pin(offset(at, between(40, 600))),
        pitchTypes: pitchTypes(),
        addresses: chance(0.5) ? [address(city, pick(WARDS))] : [],
        sourceFamilies: [source(pick(['osm', 'directory', 'google']))],
      }),
    ]
  },
  /** Branches of one chain: same brand and hotline, kilometres apart. */
  different_chain_branches: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const brand = baseName()
    const hotline = phone()
    const site = `https://${slugOf(brand)}.vn`
    const shareSite = chance(0.5)
    return [
      entity({
        names: [nameVariant(brand, pick([0, 1, 5]))],
        phones: chance(0.7) ? [formatPhone(hotline)] : [formatPhone(phone())],
        location: pin(at),
        websites: shareSite ? [site] : [],
        sourceFamilies: [source('google')],
      }),
      entity({
        names: [nameVariant(brand, pick([0, 1, 5]))],
        phones: [formatPhone(hotline)],
        location: pin(offset(at, between(2000, 25000))),
        websites: shareSite ? [`${site}/chi-nhanh-${int(2, 6)}`] : [],
        sourceFamilies: [source('google')],
      }),
    ]
  },
  /** One owner, several unrelated pitches with their own names, one phone. */
  different_same_owner_phone: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const ph = phone()
    return [
      entity({
        names: [nameVariant(baseName(), pick([0, 5]))],
        phones: [formatPhone(ph)],
        location: pin(at),
        sourceFamilies: [source('directory')],
      }),
      entity({
        names: [nameVariant(baseName(), pick([0, 5]))],
        phones: [formatPhone(ph)],
        location: chance(0.8) ? pin(offset(at, between(200, 8000))) : null,
        sourceFamilies: [source('directory')],
      }),
    ]
  },
  /** Two pitches whose names are only generic words, close together. */
  different_generic_names: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    return [
      entity({
        names: [vi(pick(GENERIC_ONLY))],
        phones: chance(0.6) ? [formatPhone(phone())] : [],
        location: pin(at),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [vi(pick(GENERIC_ONLY))],
        phones: chance(0.6) ? [formatPhone(phone())] : [],
        location: pin(offset(at, between(30, 300))),
        sourceFamilies: [source(pick(['osm', 'google']))],
      }),
    ]
  },
  /** Unrelated venues that only share a geohash neighbourhood. */
  different_unrelated_neighbours: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    return [
      entity({
        names: [nameVariant(baseName())],
        phones: chance(0.7) ? [formatPhone(phone())] : [],
        location: pin(at),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(baseName())],
        phones: chance(0.7) ? [formatPhone(phone())] : [],
        location: pin(offset(at, between(20, 1000))),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source(pick(['osm', 'directory', 'google']))],
      }),
    ]
  },
  /** A popular name in another city (found through the name-token block). */
  different_same_name_elsewhere: () => {
    const c1 = pick(CITIES)
    let c2 = pick(CITIES)
    while (c2 === c1) c2 = pick(CITIES)
    const base = baseName()
    return [
      entity({
        names: [nameVariant(base)],
        phones: [formatPhone(phone())],
        location: pin(cityPoint(c1)),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(base)],
        phones: chance(0.7) ? [formatPhone(phone())] : [],
        location: chance(0.7) ? pin(cityPoint(c2)) : null,
        addresses: [address(c2, pick(WARDS))],
        sourceFamilies: [source('directory')],
      }),
    ]
  },
  /** One directory lists two pitches with similar names a few hundred metres apart. */
  different_same_directory: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const dir = `directory_site:${pick(DIRECTORIES)}`
    const first = pick(FIRST)
    let s2 = pick(SECOND)
    const s1 = pick(SECOND)
    while (s2 === s1) s2 = pick(SECOND)
    return [
      entity({
        names: [nameVariant(vi(`${first} ${s1}`), 0)],
        phones: [formatPhone(phone())],
        location: pin(at),
        sourceFamilies: [dir],
      }),
      entity({
        names: [nameVariant(vi(`${first} ${s2}`), 0)],
        phones: chance(0.5) ? [formatPhone(phone())] : [],
        location: pin(offset(at, between(100, 350))),
        sourceFamilies: [dir],
      }),
    ]
  },
  /** Two businesses with the same distinctive name a few hundred metres apart, own numbers. */
  different_same_name_nearby: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    return [
      entity({
        names: [nameVariant(base)],
        phones: chance(0.8) ? [formatPhone(phone())] : [],
        location: pin(at),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(base)],
        phones: chance(0.8) ? [formatPhone(phone())] : [],
        location: pin(offset(at, between(150, 600))),
        pitchTypes: pitchTypes(),
        sourceFamilies: [source(pick(['google', 'directory']))],
      }),
    ]
  },
  /** One owner runs two differently named pitches side by side, one phone for both. */
  different_adjacent_same_owner: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const ph = phone()
    return [
      entity({
        names: [nameVariant(baseName(), pick([0, 5]))],
        phones: [formatPhone(ph)],
        location: pin(at),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [nameVariant(baseName(), pick([0, 5]))],
        phones: [formatPhone(ph)],
        location: pin(offset(at, between(30, 150))),
        sourceFamilies: [source(pick(['osm', 'google']))],
      }),
    ]
  },
  /** A Facebook page or directory names the pitch after its owner; the phone is the link. */
  same_listed_under_owner_name: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const ph = phone()
    return [
      entity({
        names: [nameVariant(baseName())],
        phones: [formatPhone(ph)],
        location: pin(at),
        sourceFamilies: [source('osm')],
      }),
      entity({
        names: [
          `${vi(pick(['Saan bongs', 'Saan bongs ddas mini']))} ${vi(pick(['Anh', 'Chij', 'Coo', 'Chus']))} ${vi(pick(SECOND))}`,
        ],
        phones: [formatPhone(ph)],
        location: chance(0.6) ? pin(offset(at, between(0, 60))) : null,
        sourceFamilies: [source(pick(['facebook', 'directory']))],
      }),
    ]
  },
  /*
   * ADR 0048: OpenStreetMap against a directory listing. OSM has a pin, often a name, rarely
   * a phone; the directory has a name, an address (geocoded) and a pitch count, rarely a phone.
   */
  /** One venue in both: no shared number, the link is name, place and pitch count. */
  same_osm_directory: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const ward = pick(WARDS)
    const n = int(2, 6)
    return [
      entity({
        names: [chance(0.5) ? base : nameVariant(base)],
        location: pin(at),
        pitchTypes: pitchTypes(),
        addresses: chance(0.2) ? [address(city, ward)] : [],
        sourceFamilies: [source('osm')],
        pitchCounts: chance(0.6) ? [n] : [1],
      }),
      entity({
        names: [nameVariant(base)],
        phones: chance(0.1) ? [formatPhone(phone())] : [],
        location: chance(0.85) ? directoryPin(at, chance(0.6)) : null,
        addresses: [address(city, ward)],
        sourceFamilies: [source('directory')],
        pitchCounts: chance(0.8) ? [n] : [],
      }),
    ]
  },
  /**
   * Two venues with one distinctive name: across town, or near but with different pitch
   * counts or numbers.
   */
  different_same_name_osm_directory: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const base = baseName()
    const n = int(2, 5)
    const near = chance(0.5)
    const numbered = near && chance(0.4)
    return [
      entity({
        names: [numbered ? `${base} 1` : base],
        location: pin(at),
        addresses: [],
        sourceFamilies: [source('osm')],
        pitchCounts: [n],
      }),
      entity({
        names: [numbered ? `${vi(pick(GENERIC_PREFIX))} ${base} 2` : nameVariant(base)],
        location: near
          ? geocodedPin(offset(at, between(300, 1200)), 'ward', int(900, 1800))
          : geocodedPin(offset(at, between(5000, 12000)), 'ward', int(900, 1800)),
        addresses: [address(city, pick(WARDS))],
        sourceFamilies: [source('directory')],
        pitchCounts: near && !numbered ? [n + int(1, 3)] : chance(0.5) ? [n] : [],
      }),
    ]
  },
  /** Neighbours with different names, the directory's pin a ward centroid. */
  different_osm_directory_neighbours: () => {
    const city = pick(CITIES)
    const at = cityPoint(city)
    const ward = pick(WARDS)
    const n = int(2, 5)
    return [
      entity({
        names: [baseName()],
        location: pin(at),
        sourceFamilies: [source('osm')],
        pitchCounts: [n],
      }),
      entity({
        names: [nameVariant(baseName())],
        location: directoryPin(at, true),
        addresses: [address(city, ward)],
        sourceFamilies: [source('directory')],
        pitchCounts: chance(0.5) ? [n] : [],
      }),
    ]
  },
}

const PLAN = [
  ['same_named_differently', 'same', 110],
  ['same_without_pin', 'same', 40],
  ['same_coarse_geocode', 'same', 40],
  ['same_abbreviated_or_typo', 'same', 40],
  ['same_bad_pin', 'same', 20],
  ['same_renamed_by_new_owner', 'same', 15],
  ['same_listed_under_owner_name', 'same', 20],
  ['different_numbered_siblings', 'different', 80],
  ['different_similar_neighbours', 'different', 80],
  ['different_chain_branches', 'different', 50],
  ['different_same_owner_phone', 'different', 40],
  ['different_generic_names', 'different', 40],
  ['different_unrelated_neighbours', 'different', 60],
  ['different_same_name_elsewhere', 'different', 30],
  ['different_same_directory', 'different', 20],
  ['different_same_name_nearby', 'different', 30],
  ['different_adjacent_same_owner', 'different', 20],
  // ADR 0048
  ['same_osm_directory', 'same', 40],
  ['different_same_name_osm_directory', 'different', 30],
  ['different_osm_directory_neighbours', 'different', 30],
]

const pairs = []
for (const [category, label, count] of PLAN) {
  for (let i = 0; i < count; i++) {
    const [a, b] = scenarios[category]()
    pairs.push({ id: `${category}-${String(i + 1).padStart(3, '0')}`, category, label, a, b })
  }
}

const doc = {
  $comment:
    'Labelled venue pairs for entity resolution (ADR 0037; OSM against directory pairs ADR 0048). Generated by packages/core/scripts/build-venue-match-eval.mjs (seeded): synthetic but modelled on real source patterns; phone numbers are random. Non-ASCII characters are escaped.',
  version: 1,
  pairs,
}
const json = `${JSON.stringify(doc, null, 2)}\n`.replace(
  /[\u0080-\uffff]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
)
const out = fileURLToPath(new URL('../test/fixtures/venue-match-eval.json', import.meta.url))
writeFileSync(out, json)
console.log(`venue-match-eval: ${pairs.length} pairs -> ${out}`)

export { telexWord }
