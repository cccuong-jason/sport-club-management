import keywords from '../../config/keywords.vi.json'
import { findElements, htmlToText, innerText, jsonLd } from '../html'
import { findVnPhones, normalizeVnPhone } from '../normalize/phone'
import { detectPitchTypes } from '../normalize/pitch'
import { detectSports, findCourtCounts } from '../normalize/sport'
import { parsePriceLine } from '../normalize/price'
import { alternation, fold } from '../text'
import { labelledFields } from './labels'
import type { ExtractedVenue, Extractor, VenueExtras } from './types'

/*
 * The extractor without a model (rules-v3). Good enough to run the whole pipeline with no
 * API key: it reads, in this order,
 *   1. schema.org JSON-LD (SportsActivityLocation, LocalBusiness...): name, address, phone,
 *      coordinates, hours, price range;
 *   2. list pages ("top 10 pitches in district X"): one venue per heading whose section has
 *      a labelled address or phone;
 *   3. a single venue page: the title as the name, labelled fields, phones, Zalo links,
 *      price rows, pitch sizes and map coordinates.
 * It copies strings as the page writes them; the normalizers convert them (to-candidates.ts).
 * A page without football words, whose title names no other sport either, is not a venue page.
 *
 * rules-v3 (ADR 0058) also reads the other sports: the ones a page's title, main heading and
 * venue name state, never those only its text or menu mentions. A page that names none reads
 * exactly as before, as football.
 */

export const RULES_EXTRACTOR = 'rules-v3'

/** "Name | Site", "Name - Site" or "Name <en dash> Site" in a page title. */
const TITLE_SEPARATOR = new RegExp(`\\s[|\\-${String.fromCodePoint(0x2013)}]\\s`)

const RELEVANT = new RegExp(`\\b(?:${alternation(keywords.webSearch.relevant)})\\b`)
/** Headings of list pages start with a rank: "1.", "Top 2:", "#3 -". */
const RANK = /^\s*(?:top\s*)?#?\d{1,3}\s*[.:)\-–]?\s+/i

const VENUE_TYPES = new Set([
  'sportsactivitylocation',
  'sportsclub',
  'stadiumorarena',
  'localbusiness',
  'sportslocation',
  'exercisegym',
  'place',
])

type RulesVenue = ExtractedVenue & VenueExtras

const blank = (name: string, confidence: number): RulesVenue => ({
  name,
  address: null,
  phones: [],
  zalo: [],
  website: null,
  prices: [],
  openingHours: null,
  pitchTypes: [],
  pitchCount: null,
  surface: null,
  lighting: null,
  parking: null,
  statusNotice: null,
  confidence,
  location: null,
  photos: [],
})

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN
  return Number.isFinite(n) ? n : null
}

function types(o: Record<string, unknown>): string[] {
  const t = o['@type']
  return (Array.isArray(t) ? t : [t])
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.toLowerCase())
}

function ldAddress(a: unknown): string | null {
  if (typeof a === 'string') return a.trim() || null
  if (!a || typeof a !== 'object') return null
  const o = a as Record<string, unknown>
  const parts = ['streetAddress', 'addressLocality', 'addressRegion']
    .map((k) => str(o[k]))
    .filter((x): x is string => Boolean(x))
  // Pages repeat the locality inside streetAddress; keep each part once.
  const unique = parts.filter((p, i) => !parts.slice(0, i).some((q) => fold(q).includes(fold(p))))
  return unique.length ? unique.join(', ') : null
}

function ldHours(o: Record<string, unknown>): string | null {
  const plain = o.openingHours
  if (typeof plain === 'string') return plain
  if (Array.isArray(plain)) return plain.filter((x) => typeof x === 'string').join('; ') || null
  const spec = o.openingHoursSpecification
  const list = Array.isArray(spec) ? spec : spec ? [spec] : []
  const ranges = list
    .map((s) => s as Record<string, unknown>)
    .map((s) => {
      const opens = str(s.opens)?.slice(0, 5)
      const closes = str(s.closes)?.slice(0, 5)
      return opens && closes ? `${opens}-${closes}` : null
    })
    .filter(Boolean)
  // Day lists in specifications come in English names; a single range for all is the common case.
  return ranges.length ? [...new Set(ranges)].join('; ') : null
}

function fromJsonLd(html: string, confidence: number): RulesVenue[] {
  const out: RulesVenue[] = []
  for (const o of jsonLd(html)) {
    if (!types(o).some((t) => VENUE_TYPES.has(t))) continue
    const name = str(o.name)
    if (!name) continue
    const v = blank(name, confidence)
    v.address = ldAddress(o.address)
    const phone = str(o.telephone)
    if (phone) v.phones.push(phone)
    const geo = (o.geo ?? null) as Record<string, unknown> | null
    const lat = num(geo?.latitude)
    const lng = num(geo?.longitude)
    if (
      lat !== null &&
      lng !== null &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      (lat !== 0 || lng !== 0)
    ) {
      v.location = { lat, lng }
    }
    v.openingHours = ldHours(o)
    const price = str(o.priceRange)
    if (price) v.prices.push({ text: price, pitch: null, days: null, time: null, amount: price })
    const url = str(o.url)
    if (url && /^https?:\/\//.test(url)) v.website = url
    const images = (Array.isArray(o.image) ? o.image : [o.image])
      .map(str)
      .filter((x): x is string => Boolean(x))
    v.photos = images.filter((u) => /^https?:\/\//.test(u)).slice(0, 5)
    out.push(v)
  }
  return out
}

/** Coordinates in map links and embeds: "@10.73,106.72", "!3d10.73!4d106.72", "q=10.73,106.72". */
export function mapCoordinates(html: string): { lat: number; lng: number } | null {
  const patterns = [
    /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/,
    /google\.[a-z.]+\/maps[^"'\s<>]*@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/,
    /maps[^"'\s<>]*[?&](?:q|ll|query|center|destination)=(-?\d{1,2}\.\d{3,})(?:,|%2C)\s*(-?\d{1,3}\.\d{3,})/i,
  ]
  for (const re of patterns) {
    const m = re.exec(html)
    if (!m) continue
    const lat = Number(m[1])
    const lng = Number(m[2])
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
  }
  return null
}

function zaloLinks(html: string): string[] {
  return [
    ...new Set(
      [...html.matchAll(/zalo\.me\/(\+?\d[\d.\s-]{7,14}\d)/gi)].map((m) => `zalo.me/${m[1]}`),
    ),
  ]
}

function telLinks(html: string): string[] {
  return [
    ...new Set(
      [...html.matchAll(/href\s*=\s*["']tel:([+\d\s.()-]{8,20})["']/gi)].map((m) => m[1]!.trim()),
    ),
  ]
}

/** An amount with a unit or a money suffix ("300k", "250.000d", "1tr2"). */
const AMOUNT = /\d[\d.,]*\s*(?:k|d|dong|vnd|tr|trieu)\b/g

/** A line with several amounts ("san 5: 300k/h, san 7: 500k/h") splits into one row per clause. */
function clauses(line: string): string[] {
  if ((fold(line).match(AMOUNT) ?? []).length < 2) return [line]
  return line.split(/\s*[;,]\s*|\.\s+/).filter((c) => c.trim())
}

function priceRows(text: string): RulesVenue['prices'] {
  return text
    .split('\n')
    .flatMap(clauses)
    .map((line) => ({ line, parsed: parsePriceLine(line) }))
    .filter(
      (p) =>
        p.parsed &&
        !p.parsed.amount.implicitThousands &&
        (p.parsed.amount.unit || /\d\s*(?:k|d|tr|vnd)\b/.test(fold(p.line))),
    )
    .slice(0, 50)
    .map((p) => ({ text: p.line, pitch: null, days: null, time: null, amount: p.line }))
}

/** Fills a venue from a block of text (a whole page or one list item) and its HTML. */
function fillFromBlock(v: RulesVenue, text: string, html: string, single: boolean) {
  const f = labelledFields(text)
  v.address ??= f.address[0] ?? null
  const phones = [...f.phone, ...telLinks(html)]
  if (single) phones.push(...findVnPhones(text))
  for (const p of phones) {
    const n = normalizeVnPhone(p) ?? findVnPhones(p)[0] ?? null
    if (n && !v.phones.some((x) => normalizeVnPhone(x) === n)) v.phones.push(p)
  }
  v.zalo.push(...f.zalo.filter((z) => /\d/.test(z)), ...zaloLinks(html))
  v.openingHours ??= f.hours[0] ?? null
  if (!v.website) {
    const site = f.website.find((w) => /^https?:\/\//.test(w))
    if (site) v.website = site
  }
  const labelledPrices = f.price.map((p) => ({
    text: p,
    pitch: null,
    days: null,
    time: null,
    amount: p,
  }))
  v.prices.push(
    ...labelledPrices,
    ...priceRows(text).filter((r) => !labelledPrices.some((l) => r.text.includes(l.text))),
  )
  v.pitchTypes = detectPitchTypes(text)
    .filter((t) => t !== 'other')
    .map((t) => `san ${t}`)
  v.location ??= mapCoordinates(html)
}

function sections(html: string): { heading: string; html: string }[] {
  const heads = [...html.matchAll(/<h([2-4])\b[^>]*>[\s\S]*?<\/h\1\s*>/gi)]
  return heads.map((m, i) => {
    const start = m.index + m[0].length
    const end = heads[i + 1]?.index ?? html.length
    return { heading: innerText(m[0]), html: html.slice(start, end) }
  })
}

function listVenues(html: string, confidence: number): RulesVenue[] {
  const out: RulesVenue[] = []
  for (const s of sections(html.replace(/<!--[\s\S]*?-->/g, ' '))) {
    const heading = s.heading.replace(RANK, '').trim()
    if (
      !heading ||
      heading.length > 120 ||
      !(RELEVANT.test(fold(heading)) || others(heading).length > 0)
    )
      continue
    const text = htmlToText(s.html)
    const f = labelledFields(text)
    if (!f.address.length && !f.phone.length && !telLinks(s.html).length) continue
    const v = blank(heading, confidence)
    fillFromBlock(v, text, s.html, false)
    out.push(v)
  }
  return out
}

/** Football words in the words every page of a booking site shares do not make a sport. */
const others = (text: string) => detectSports(text).filter((s) => s !== 'football')

/**
 * Adds the sports a venue's own heading states. Its rows then belong to the sport they name
 * (to-candidates.ts), and pitch sizes only count when football is one of them.
 */
function addSports(v: RulesVenue, stated: string, text: string) {
  const sports = detectSports(stated)
  if (!others(stated).length) return
  const counts = findCourtCounts(text)
  v.sports = sports.map((sport) => ({
    sport,
    courts: counts.get(sport) ?? null,
    surface: null,
    cover: null,
    hours: null,
    pitchSizes: [],
    prices: [],
  }))
}

/** The extractor without a model; it costs no tokens and is always available. */
export function rulesExtractor(): Extractor {
  return {
    id: RULES_EXTRACTOR,
    availability: () => ({ enabled: true }),
    estimateTokens: () => 0,
    async extract(input) {
      const html = input.html ?? ''
      const h1 = html ? innerText(findElements(html, { tag: 'h1' })[0]) : ''
      const heading = `${input.title ?? ''}\n${h1}`
      const relevant =
        RELEVANT.test(fold(`${input.title ?? ''}\n${input.text}`)) || others(heading).length > 0
      let venues: RulesVenue[] = []
      if (relevant) {
        venues = html ? fromJsonLd(html, 0.5) : []
        if (venues.length === 1) fillFromBlock(venues[0]!, input.text, html, true)
        if (venues.length === 0 && html) {
          const list = listVenues(html, 0.4)
          if (list.length >= 2) venues = list
        }
        if (venues.length === 0) {
          const name = (input.title?.split(TITLE_SEPARATOR)[0]?.trim() || h1).slice(0, 200)
          if (name) {
            const v = blank(name, 0.35)
            fillFromBlock(v, input.text, html, true)
            venues = [v]
          }
        }
        const single = venues.length === 1
        for (const v of venues) {
          // A list's title gives the sport of the venues whose own heading names none.
          const own = others(v.name).length > 0 && !single
          addSports(v, own ? v.name : `${heading}\n${v.name}`, single ? input.text : '')
        }
      }
      return {
        page: { isVenuePage: venues.length > 0, postDate: null, venues },
        usage: { inputTokens: 0, outputTokens: 0 },
        truncated: false,
      }
    },
  }
}
