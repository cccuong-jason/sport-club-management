import { z } from 'zod'
import { ExternalGame, venueSport } from '@scm/contract'
import { loadAreas, type Area } from '../area'
import { CrawlError } from '../errors'
import { findVnPhones } from '../normalize/phone'
import { placeKey } from '../sites/common'
import type { GamePage, GameParser, GameSource } from './types'

/*
 * vmito.com: the public pages carry the games they show as data for the page's own scripts
 * (React's inline payload). That data also holds hosts, phone numbers, avatars, notes, even
 * wifi passwords, so the schema below names the few keys we read and zod drops every other
 * key on the spot: nothing else leaves this file, in a value, a log line or an error.
 */

const Settings = z.object({
  gamePath: z.string().startsWith('/').endsWith('/'),
  sports: z.record(z.string(), venueSport),
  /** Level code and name, lowest first. */
  levels: z.array(z.tuple([z.number().int(), z.string().min(1)])).min(1),
})

const text = z.string().nullish()
const amount = z.number().int().min(0).max(100_000_000).nullish().catch(null)

const Session = z.object({
  id: z.string().regex(/^[a-z0-9]{10,40}$/),
  sportType: z.string(),
  status: z.string(),
  startTime: z.iso.datetime({ offset: true }),
  endTime: z.iso.datetime({ offset: true }),
  registrationOpen: z.boolean().nullish(),
  allowNewPlayers: z.boolean().nullish(),
  isInternal: z.boolean().nullish(),
  /** Whether there is one, never the code itself. */
  accessCode: z
    .unknown()
    .optional()
    .transform((v) => v !== null && v !== undefined && v !== ''),
  isCrawled: z.boolean().nullish(),
  externalSource: z
    .unknown()
    .optional()
    .transform((v) => v !== null && v !== undefined),
  requiredLevels: z.array(z.number()).nullish().catch(null),
  numberOfCourts: z.number().int().positive().nullish().catch(null),
  maxPlayersPerCourt: z.number().int().positive().nullish().catch(null),
  _count: z
    .object({ players: z.number().int().min(0) })
    .nullish()
    .catch(null),
  feeConfig: z
    .object({ feeType: text, maleFee: amount, femaleFee: amount, splitPerPlayer: amount })
    .nullish()
    .catch(null),
  // The site's venue directory. A place the host typed (customLocation*, location) is free
  // text and is not read.
  venue: z
    .object({ name: text, district: text, newDistrict: text, city: text, newCity: text })
    .nullish()
    .catch(null),
})
type Session = z.infer<typeof Session>

const changed = () => new CrawlError('page_changed', false)

/** Joins the string chunks of React's inline payload (`self.__next_f.push([1,"..."])`). */
function payload(html: string): string {
  let out = ''
  for (const m of html.matchAll(/self\.__next_f\.push\((\[1,[\s\S]*?\])\)<\/script>/g)) {
    try {
      const chunk = (JSON.parse(m[1]!) as unknown[])[1]
      if (typeof chunk === 'string') out += chunk
    } catch {
      throw changed()
    }
  }
  return out
}

/** The JSON value right after `"key":`, or undefined when the key is not there. */
function valueOf(data: string, key: string): unknown {
  const at = data.indexOf(`"${key}":`)
  if (at < 0) return undefined
  const from = at + key.length + 3
  let depth = 0
  let quoted = false
  for (let i = from; i < data.length; i++) {
    const c = data[i]!
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
      continue
    }
    if (c === '"') quoted = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(data.slice(from, i + 1)) as unknown
        } catch {
          return undefined
        }
      }
    }
    if (depth <= 0 && (c === ',' || c === '}')) return undefined // null, a number, a string
  }
  return undefined
}

const VN_OFFSET_MS = 7 * 3_600_000
/** The instant with the clock of Asia/Ho_Chi_Minh, which has no daylight saving. */
const vnTime = (iso: string) =>
  new Date(Date.parse(iso) + VN_OFFSET_MS).toISOString().replace(/\.\d+Z$/, '+07:00')

const clean = (s: string | null | undefined, max: number): string | null => {
  const t = s?.replace(/\s+/g, ' ').trim()
  return t && t.length <= max ? t : null
}

const CONTACT = /@|https?:|www\.|zalo|facebook|fb\.com/i
/** A name with a way to reach someone in it is not only a venue's name. */
const venueName = (s: string | null | undefined): string | null => {
  const t = clean(s, 120)
  return t && !CONTACT.test(t) && findVnPhones(t).length === 0 ? t : null
}

function provinceNamer(areas: readonly Area[]) {
  const byKey = new Map<string, string>()
  for (const a of areas) {
    if (a.kind === 'district') continue
    for (const n of [a.name, ...a.legacyProvinces]) byKey.set(placeKey(n), a.name)
  }
  // The current province: "Bien Hoa, Dong Nai" and "Binh Duong" both end up under today's name.
  return (label: string | null) => (label ? (byKey.get(placeKey(label)) ?? label) : null)
}

/** Why a listed game is not one a stranger can join from here, or null. */
function refusal(s: Session): string | null {
  if (s.status !== 'PREPARING') return 'not_open'
  if (s.registrationOpen === false || s.allowNewPlayers === false) return 'not_open'
  if (s.isInternal === true || s.accessCode) return 'private'
  // Copied from another site, often a social network we may not read: not ours to copy again.
  if (s.isCrawled === true || s.externalSource) return 'reposted'
  return null
}

function priceOf(fee: Session['feeConfig']): ExternalGame['price'] {
  if (!fee) return null
  const amounts = (
    fee.feeType === 'FIXED' ? [fee.maleFee, fee.femaleFee] : [fee.splitPerPlayer]
  ).filter((n): n is number => typeof n === 'number')
  return amounts.length ? { minVnd: Math.min(...amounts), maxVnd: Math.max(...amounts) } : null
}

function freePlaces(s: Session): number | null {
  if (!s.numberOfCourts || !s.maxPlayersPerCourt || !s._count) return null
  return Math.max(0, s.numberOfCourts * s.maxPlayersPerCourt - s._count.players)
}

export function vmitoParser(source: GameSource, areas: readonly Area[] = loadAreas()): GameParser {
  const settings = Settings.parse(source.settings)
  const provinceOf = provinceNamer(areas)

  /** "Lowest \u2013 highest" of the levels a game asks for. */
  const levelOf = (codes: number[] | null | undefined): string | null => {
    const names = settings.levels.filter(([code]) => codes?.includes(code)).map(([, name]) => name)
    if (names.length === 0) return null
    return names.length === 1 ? names[0]! : `${names[0]} \u2013 ${names.at(-1)}`
  }

  const read = (raw: unknown, now: Date): ExternalGame | string => {
    const parsed = Session.safeParse(raw)
    if (!parsed.success) return 'unreadable'
    const s = parsed.data
    const why = refusal(s)
    if (why) return why
    if (Date.parse(s.startTime) <= now.getTime()) return 'started'
    const sport = settings.sports[s.sportType]
    if (!sport) return 'unsupported_sport'
    const game = ExternalGame.safeParse({
      source: source.id,
      sourceName: source.name,
      // The site's own links carry the title, which can hold a name; the id opens the same page.
      sourceUrl: new URL(settings.gamePath + s.id, source.baseUrl).href,
      sport,
      startsAt: vnTime(s.startTime),
      endsAt: vnTime(s.endTime),
      venueName: venueName(s.venue?.name),
      area: {
        ward: clean(s.venue?.newDistrict, 80),
        district: clean(s.venue?.district, 80),
        province: provinceOf(clean(s.venue?.city, 80) ?? clean(s.venue?.newCity, 80)),
      },
      level: levelOf(s.requiredLevels),
      price: priceOf(s.feeConfig),
      freePlaces: freePlaces(s),
    })
    return game.success ? game.data : 'unreadable'
  }

  const page = (items: unknown[], now: Date): GamePage => {
    const out: GamePage = { games: [], skipped: [] }
    for (const item of items) {
      const r = read(item, now)
      if (typeof r === 'string') out.skipped.push(r)
      else out.games.push(r)
    }
    return out
  }

  return {
    listing(html, now) {
      const items = valueOf(payload(html), 'initialSessions')
      if (!Array.isArray(items)) throw changed()
      const out = page(items, now)
      // Every entry unreadable means the site changed its data, not that all games are odd.
      if (items.length > 0 && out.skipped.filter((s) => s === 'unreadable').length === items.length)
        throw changed()
      return out
    },
    game(html, now) {
      const item = valueOf(payload(html), 'initialSession')
      if (item === undefined) throw changed()
      return page([item], now)
    },
  }
}
