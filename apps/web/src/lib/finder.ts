import { distanceKm, type Point } from './distance'

/*
 * "A game that suits me" on the landing (ADR 0063): what the visitor said, which real games suit it
 * and why, and what differs in the nearest ones. Pure and small: the server draws the first answer
 * with it and the browser every next one, so both always agree. What the visitor said lives in the
 * address; their position never does.
 */

/** The four levels a visitor picks from, as the app's bands (1 to 5) each stands for. */
export const LEVELS = [
  { id: 1, bands: [1, 1] },
  { id: 2, bands: [2, 2] },
  { id: 3, bands: [3, 3] },
  { id: 4, bands: [4, 5] },
] as const
export type LevelId = (typeof LEVELS)[number]['id']
export const bandsOf = (level: LevelId) => LEVELS[level - 1]!.bands

/** The landing's order, most played first. */
export const FINDER_SPORTS = [
  'football',
  'badminton',
  'pickleball',
  'basketball',
  'volleyball',
  'tennis',
  'futsal',
  'table_tennis',
] as const
export type FinderSport = (typeof FINDER_SPORTS)[number]

/** `elsewhere`: every place we have no drawing of. */
export const CITY_IDS = ['ho-chi-minh-city', 'ha-noi', 'elsewhere'] as const
export type CityId = (typeof CITY_IDS)[number]

/** `id`: an area's GSO code, or the name an older link has for it ("quan-7"). */
export type Area = Point & { id: string; city: CityId }

/** A GSO code: two digits for a province, five for a ward or commune. */
export const isAreaCode = (id: string | null | undefined): id is string =>
  /^(\d{2}|\d{5})$/.test(id ?? '')

export type Choices = {
  sport: FinderSport | null
  /** Vietnam dates, yyyy-mm-dd. */
  days: string[]
  area: string | null
  level: LevelId | null
  /** Only when the visitor picked it; an area says its city by itself. */
  city: CityId | null
}

export const NO_CHOICES: Choices = { sport: null, days: [], area: null, level: null, city: null }

type Params = Partial<Record<'sport' | 'days' | 'area' | 'level' | 'city', string | string[]>>

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const known = <T extends string>(list: readonly T[], v: string): T | null =>
  list.includes(v as T) ? (v as T) : null

export function parseLevel(raw: string | string[] | undefined): LevelId | null {
  return LEVELS.find((l) => String(l.id) === one(raw))?.id ?? null
}

/** From an address anybody can write: what is not known is dropped, never an error. An area's code is taken as it is. */
export function parseChoices(
  params: Params,
  days: readonly string[],
  areas: readonly Area[],
): Choices {
  const asked = one(params.days).split(',')
  const asArea = one(params.area)
  const area = areas.find((a) => a.id === asArea) ?? null
  return {
    sport: known(FINDER_SPORTS, one(params.sport)),
    days: days.filter((d) => asked.includes(d)),
    area: area?.id ?? (isAreaCode(asArea) ? asArea : null),
    level: parseLevel(params.level),
    city: area ? area.city : known(CITY_IDS, one(params.city)),
  }
}

/** The choices as a query, '' without any; always in one order, so equal choices are one address. */
export function choicesQuery(c: Choices): string {
  const q = [
    c.sport && `sport=${c.sport}`,
    c.days.length > 0 && `days=${c.days.join(',')}`,
    c.area && `area=${c.area}`,
    c.level && `level=${c.level}`,
    !c.area && c.city && `city=${c.city}`,
  ].filter(Boolean)
  return q.length ? `?${q.join('&')}` : ''
}

/**
 * The same choices in the words of the Games page, which shows one day or all of its strip. Days the
 * strip does not reach would be lost in "all", so then it opens on the first day they picked.
 */
export function gamesQuery(c: Choices, strip: readonly string[]): string {
  const oneDay = c.days.length === 1 || c.days.some((d) => !strip.includes(d))
  const q = [
    c.sport && `sport=${c.sport}`,
    oneDay && `day=${c.days[0]}`,
    c.area ? `area=${c.area}` : c.city && c.city !== 'elsewhere' && `area=${c.city}`,
    c.level && `level=${c.level}`,
  ].filter(Boolean)
  return q.length ? `?${q.join('&')}` : ''
}

/** And of the form that opens a game. */
export function newGameQuery(c: Choices): string {
  const q = [
    c.sport && `sport=${c.sport}`,
    c.days[0] && `date=${c.days[0]}`,
    c.area && `area=${c.area}`,
    c.level && `level=${c.level}`,
  ].filter(Boolean)
  return q.length ? `?${q.join('&')}` : ''
}

const DAY_MS = 86_400_000

export const toggleDay = (days: readonly string[], day: string) =>
  days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort()

/** The first answers to "which day?": today, tomorrow and the weekend, also when it is today. */
export function firstDays(days: readonly string[]): string[][] {
  const weekend = days.map((_, i) => days.slice(i, i + 2)).filter(isWeekend)
  return [...days.slice(0, 2).map((d) => [d]), ...weekend.slice(0, 1)]
}

export const sameDays = (a: readonly string[], b: readonly string[]) => a.join() === b.join()

/** Saturday and the Sunday after it, whenever they are. */
export const isWeekend = (days: readonly string[]) =>
  days.length === 2 &&
  new Date(`${days[0]}T00:00:00Z`).getUTCDay() === 6 &&
  Date.parse(days[1]!) - Date.parse(days[0]!) === DAY_MS

/** Each unbroken run of days, first to last. */
function runsOf(days: readonly string[]): string[][] {
  const runs: string[][] = []
  for (const day of days) {
    const run = runs.at(-1)
    if (run && Date.parse(day) - Date.parse(run.at(-1)!) === DAY_MS) run.push(day)
    else runs.push([day])
  }
  return runs
}

/** The longest list of dates the card has room for. */
const DATES_MAX = 16

/**
 * The dates as they stand on the card: "26", "26-27" for days in a row, "28, 30". `month` says
 * whether they are all of one, which then stands beside them; else each carries its own ("30/12, 2/1").
 * Null text: too many to list.
 */
export function datesOf(days: readonly string[]): { text: string | null; month: boolean } {
  const month = days.every((d) => d.slice(0, 7) === days[0]!.slice(0, 7))
  const date = (d: string, own = !month) =>
    Number(d.slice(8)) + (own ? `/${Number(d.slice(5, 7))}` : '')
  const text = runsOf(days)
    .map((run) => {
      const [first, last] = [run[0]!, run.at(-1)!]
      if (first === last) return date(first)
      return `${date(first, !month && first.slice(0, 7) !== last.slice(0, 7))}\u2013${date(last)}`
    })
    .join(', ')
  return { text: text.length > DATES_MAX ? null : text, month }
}

/** The sports of a city, those with most games first; without a difference, the landing's order. */
export function sportsByGames(games: readonly Findable[], city: CityId): FinderSport[] {
  const count = (sport: string) => games.filter((g) => g.sport === sport && inCity(g, city)).length
  return [...FINDER_SPORTS].sort((a, b) => count(b) - count(a))
}

/** What matching needs to know of a game. */
export type Findable = {
  id: string
  sport: string
  startsAt: string
  /** Its Vietnam date. */
  day: string
  levelMin: number
  levelMax: number
  /** Its own position; null when nobody gave one. */
  at: Point | null
  /** The area its address or position is in, if we know it. */
  area: string | null
  /** The codes of the ward and the province it is in (ADR 0095). */
  ward?: string | null
  province?: string | null
  /** Null when nothing says which city it is in. */
  city: CityId | null
}

/** One thing that suits, or one that differs. */
export type Reason =
  | { is: 'sport' }
  | { is: 'day' }
  /** Kilometres from the visitor or from the area's centre. */
  | { is: 'near'; km: number }
  | { is: 'area' }
  | { is: 'level' }
  | { not: 'sport' }
  | { not: 'day' }
  | { not: 'near'; km: number }
  | { not: 'area' }
  /** Nobody said where it is. */
  | { not: 'place' }
  | { not: 'level'; harder: boolean }

export type Judged<G> = { game: G; yes: Reason[]; no: Reason[]; km: number | null }

/** This close is "around here"; the big cities without a drawing count as a whole. */
export const NEAR_KM = 6
export const CITY_KM = 30

type Where = {
  choices: Choices
  me: Point | null
  areas: readonly Area[]
  /** Any of these instead of the one in `choices`: a player may play several (ADR 0064). */
  sports?: readonly string[]
}

function judge<G extends Findable>(game: G, { choices, me, areas, sports }: Where) {
  const yes: Reason[] = []
  const no: Reason[] = []
  let cost = 0
  const miss = (reason: Reason, by: number) => {
    no.push(reason)
    cost += 4 + by
  }
  const wanted = sports ?? (choices.sport ? [choices.sport] : [])
  if (wanted.length) {
    if (wanted.includes(game.sport)) yes.push({ is: 'sport' })
    else miss({ not: 'sport' }, 100)
  }
  if (choices.days.length) {
    if (choices.days.includes(game.day)) yes.push({ is: 'day' })
    else {
      const away = choices.days.map((d) => Math.abs(Date.parse(d) - Date.parse(game.day)) / DAY_MS)
      miss({ not: 'day' }, 3 + Math.min(...away))
    }
  }
  const area = me ? null : areas.find((a) => a.id === choices.area)
  const from = me ?? area ?? null
  const km = from && game.at ? distanceKm(from, game.at) : null
  if (from) {
    const reach = area?.city === 'elsewhere' ? CITY_KM : NEAR_KM
    if (area && isAreaCode(area.id) && inArea(game, area.id)) yes.push({ is: 'area' })
    else if (area && game.area === area.id)
      yes.push(km === null ? { is: 'area' } : { is: 'near', km })
    else if (km !== null) {
      // A ward or a province is what lies inside its border, as on the map of games.
      if (km <= reach && !(area && isAreaCode(area.id))) yes.push({ is: 'near', km })
      else miss({ not: 'near', km }, 3 + Math.max(0, km - reach) / 2)
    } else if (game.area) miss({ not: 'area' }, 6)
    else miss({ not: 'place' }, 8)
  }
  if (choices.level) {
    const [low, high] = bandsOf(choices.level)
    if (game.levelMin <= high && game.levelMax >= low) yes.push({ is: 'level' })
    else {
      const harder = game.levelMin > high
      miss({ not: 'level', harder }, 3 + (harder ? game.levelMin - high : low - game.levelMax))
    }
  }
  return { game, yes, no, km, cost }
}

export type Found<G> = {
  /** They suit everything the visitor said, soonest first. */
  fit: Judged<G>[]
  /** The nearest of the others, least different first. */
  near: Judged<G>[]
  /** The one answer: the soonest that suits, else the nearest miss. */
  best: Judged<G> | null
}

/** Whether a game is in the ward or province of this code. */
export const inArea = (game: Findable, code: string) => game.ward === code || game.province === code

/** Which games a city shows: its own, and those of which nobody knows the city. Null: all. */
export const inCity = (game: Findable, city: CityId | null) =>
  city === null || game.city === city || game.city === null

const NEAR_SHOWN = 4
/** Cards of games that suit: a first few, more once the visitor said something. */
export const fitShown = (asked: boolean) => (asked ? 8 : 4)

export function findGames<G extends Findable>(
  games: readonly G[],
  city: CityId | null,
  where: Where,
): Found<G> {
  const start = (g: Findable) => Date.parse(g.startsAt)
  const judged = games.filter((g) => inCity(g, city)).map((g) => judge(g, where))
  const fit = judged
    .filter((j) => j.no.length === 0)
    .sort((a, b) => start(a.game) - start(b.game) || (a.game.id < b.game.id ? -1 : 1))
  const missed = judged
    .filter((j) => j.no.length > 0)
    .sort((a, b) => a.cost - b.cost || start(a.game) - start(b.game))
  // Another sport is only an answer when there is no other game of theirs at all.
  const same = missed.filter((j) => j.cost < 100)
  const near = (same.length || fit.length ? same : missed).slice(0, NEAR_SHOWN)
  return { fit, near, best: fit[0] ?? near[0] ?? null }
}

/**
 * Whether we have every game of a day: the read went past it (`until`, null when it saw all), or the
 * day was read by itself. Of any other day nobody may say it has no game.
 */
export const isRead = (day: string, until: string | null, alone: readonly string[] = []) =>
  until === null || alone.includes(day) || Date.parse(`${day}T24:00:00+07:00`) <= Date.parse(until)

/** The city to open on when nobody said one: the drawn one with more games, else the first. */
export function defaultCity(games: readonly Findable[]): CityId {
  const count = (city: CityId) => games.filter((g) => g.city === city).length
  return count('ha-noi') > count('ho-chi-minh-city') ? 'ha-noi' : 'ho-chi-minh-city'
}

export const hasChoices = (c: Choices, me: Point | null) =>
  !!(c.sport || c.days.length || c.area || c.level || me)

/** Sign-up, then on to the page the visitor asked for (Clerk reads `redirect_url`). */
export const signUpHref = (locale: string, path: string) =>
  `/${locale}/sign-up?redirect_url=${encodeURIComponent(`/${locale}${path}`)}`

/** Sign-in, then back to a page that needs an account. */
export const signInHref = (locale: string, path: string) =>
  `/${locale}/sign-in?redirect_url=${encodeURIComponent(`/${locale}${path}`)}`

/**
 * Sign-in for somebody who joins no game in particular: `/welcome` asks a new player the rest and
 * sends everybody else on with these choices (ADR 0064).
 */
export function welcomeHref(
  locale: string,
  c: Choices,
  page: 'sign-up' | 'sign-in',
  /** They asked for the Games page, whatever they chose. */
  to?: 'games',
) {
  const q = choicesQuery(c)
  const next = `/${locale}/welcome${q}${to ? `${q ? '&' : '?'}to=${to}` : ''}`
  return `/${locale}/${page}?redirect_url=${encodeURIComponent(next)}`
}

/**
 * Bands from the level they look for to a game's: 0 when it suits, null when they never said. Only
 * the order of the suggestions uses it; a card never claims it (ADR 0064).
 */
export function suitGap(
  g: { levelMin: number; levelMax: number },
  level: LevelId | null,
): number | null {
  if (!level) return null
  const [low, high] = bandsOf(level)
  return g.levelMin > high ? g.levelMin - high : g.levelMax < low ? g.levelMax - low : 0
}
