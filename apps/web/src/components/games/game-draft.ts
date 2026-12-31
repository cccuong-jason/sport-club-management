import type { GamePosition } from '@scm/contract'
import type { Point } from '@/lib/distance'
import { clock, endOf, lengthsOf, type PlayTime } from '@/lib/play-time'

/*
 * What somebody has said of a new game so far (ADR 0053, 0079), what is still wrong with it, and the form
 * the server action reads. Pure: the action stays the only place that turns a form into a game.
 */

export const STEPS = ['sport', 'when', 'where', 'who', 'review'] as const
export type Step = (typeof STEPS)[number]

export type GameDraft = {
  sport: string
  format: string
  /** "2027-01-02". */
  day: string
  time: PlayTime
  /** The name as typed or picked. */
  venue: string
  /** The venue of the directory behind the name; typing another name lets go of it. */
  listed: { slug: string; district: string | null; at: Point | null } | null
  address: string
  /** A fill-in asks for positions, not for a number of people. */
  byPosition: boolean
  positions: Record<GamePosition, number>
  capacity: number
  organiserPlays: boolean
  levels: { min: number; max: number }
  gender: '' | 'mixed' | 'men' | 'women'
  /** As typed. */
  price: string
  bank: { bin: string; number: string; name: string }
  note: string
  joinMode: 'instant' | 'request'
  cutoff: number
  visibility: 'public' | 'unlisted'
  forClub: boolean
}

export type Limits = {
  capacityMin: number
  capacityMax: number
  positionMax: number
  cutoffMax: number
  cutoffDefault: number
  priceMax: number
}

const CAPACITY = { open_session: 8, fill_in: 2 } as Record<string, number>

export const startDraft = (o: {
  sport: string
  day: string
  venue: { slug: string; name: string; at: Point | null } | null
  address: string
  levels: readonly [number, number] | undefined
  cutoff: number
}): GameDraft => ({
  sport: o.sport,
  format: 'open_session',
  day: o.day,
  time: { start: 18 * 60, length: lengthsOf(o.sport).usual },
  venue: o.venue?.name ?? '',
  listed: o.venue && { slug: o.venue.slug, district: null, at: o.venue.at },
  address: o.address,
  byPosition: true,
  positions: { gk: 0, df: 0, mf: 1, fw: 1 },
  capacity: CAPACITY.open_session!,
  organiserPlays: false,
  levels: { min: o.levels?.[0] ?? 1, max: o.levels?.[1] ?? 5 },
  gender: '',
  price: '',
  bank: { bin: '', number: '', name: '' },
  note: '',
  joinMode: 'instant',
  cutoff: o.cutoff,
  visibility: 'public',
  forClub: false,
})

/** Another sport brings its usual length along, unless another one was chosen; and only its formats. */
export function withSport(d: GameDraft, sport: string, formats: readonly string[]): GameDraft {
  const untouched = d.time.length === lengthsOf(d.sport).usual
  const next = {
    ...d,
    sport,
    time: untouched ? { ...d.time, length: lengthsOf(sport).usual } : d.time,
  }
  return formats.includes(d.format) ? next : withFormat(next, formats[0] ?? d.format)
}
/** Each kind of game starts from its own usual number. */
export const withFormat = (d: GameDraft, format: string): GameDraft => ({
  ...d,
  format,
  capacity: CAPACITY[format] ?? d.capacity,
})

export const priceOf = (d: GameDraft) => Math.max(0, Math.trunc(Number(d.price)) || 0)

/** The places of the game; `positioned` when the sport has positions and they are asked for. */
export function placesOf(d: GameDraft, hasPositions: boolean) {
  const positioned = hasPositions && d.format === 'fill_in' && d.byPosition
  const capacity = positioned
    ? Object.values(d.positions).reduce((sum, n) => sum + n, 0)
    : d.capacity
  const taken = d.organiserPlays ? Math.min(1, capacity) : 0
  return { positioned, capacity, taken, left: capacity - taken }
}

export const startOf = (d: GameDraft) => new Date(`${d.day}T${clock(d.time.start)}:00+07:00`)

/** Something of the person's own that already stands in their schedule. */
export type Busy = { day: string; sport: string; from: number; to: number | null }

/** What the game would run into. A club's event has no end: it only clashes when it starts meanwhile. */
export function clashOf(d: GameDraft, busy: readonly Busy[]): Busy | null {
  const from = startOf(d).getTime()
  const to = from + d.time.length * 60_000
  return busy.find((b) => b.from < to && (b.to === null ? b.from >= from : b.to > from)) ?? null
}

/** A key of `GameForm.errors` by field. */
export type Errors = Partial<
  Record<'time' | 'venue' | 'places' | 'price' | 'bin' | 'number' | 'name', string>
>

export function errorsOf(
  step: Step,
  d: GameDraft,
  o: { now: number; limits: Limits; hasPositions: boolean; hasAccount: boolean },
): Errors {
  const e: Errors = {}
  if (step === 'when' && startOf(d).getTime() <= o.now) e.time = 'past'
  if (step === 'where' && d.venue.trim().length < 2) e.venue = 'venue'
  if (step === 'who') {
    const { capacity, positioned } = placesOf(d, o.hasPositions)
    if (positioned && capacity === 0) e.places = 'positions'
    else if (capacity < o.limits.capacityMin || capacity > o.limits.capacityMax)
      e.places = 'capacity'
    const typed = Number(d.price)
    if (!(typed >= 0 && typed <= o.limits.priceMax)) e.price = 'price'
    else if (priceOf(d) > 0 && !o.hasAccount) {
      if (!/^\d{6}$/.test(d.bank.bin.trim())) e.bin = 'bin'
      if (!/^[0-9A-Za-z]{4,19}$/.test(d.bank.number.trim())) e.number = 'number'
      if (!d.bank.name.trim()) e.name = 'name'
    }
  }
  return e
}

/** What `createGameAction` reads. */
export function formOf(d: GameDraft, o: { hasPositions: boolean; hasAccount: boolean }): FormData {
  const { positioned } = placesOf(d, o.hasPositions)
  const price = priceOf(d)
  const values: Record<string, string | number | false> = {
    sport: d.sport,
    format: d.format,
    date: d.day,
    startTime: clock(d.time.start),
    endTime: clock(endOf(d.time)),
    venueName: d.venue.trim(),
    venueSlug: d.listed?.slug ?? false,
    venueAddress: !d.listed && d.address.trim(),
    capacity: d.capacity,
    byPosition: positioned && 'on',
    organiserPlays: d.organiserPlays && 'on',
    levelMin: d.levels.min,
    levelMax: d.levels.max,
    genderMix: d.gender,
    pricePerPerson: price,
    note: d.note.trim(),
    joinMode: d.joinMode,
    leaveCutoffHours: d.cutoff,
    visibility: d.visibility,
    forClub: d.forClub && 'on',
    ...(positioned &&
      Object.fromEntries(Object.entries(d.positions).map(([p, n]) => [`pos_${p}`, n]))),
    ...(price > 0 &&
      !o.hasAccount && {
        bankBin: d.bank.bin.trim(),
        accountNumber: d.bank.number.trim(),
        accountName: d.bank.name.trim(),
      }),
  }
  const form = new FormData()
  for (const [key, value] of Object.entries(values))
    if (value !== false) form.set(key, String(value))
  return form
}

/** The hour of an instant in Vietnam. */
export const hourOf = (at: number) => clock(at / 60_000 + 7 * 60)
