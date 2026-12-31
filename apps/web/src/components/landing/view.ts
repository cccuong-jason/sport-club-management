import type { Fact, LevelKind } from '@/components/match/card-text'
import { formatKm } from '@/lib/distance'
import type { Choices, CityId, Findable, Judged, Reason } from '@/lib/finder'

/*
 * What the landing's finder shows, in words (ADR 0063). The server writes every sentence that
 * belongs to a game (`finder-view.ts`) and hands over the few that depend on a choice as templates,
 * so the page needs no translation code. Pure, for both sides.
 */

export type GameView = Findable & {
  sportName: string
  time: string
  /** "Tonight". */
  when: string
  title: string
  venue: string
  /** The district in the visitor's language. */
  district: string | null
  taken: number
  capacity: number
  /** The host answers every request. */
  asks: boolean
  level: { kind: LevelKind; label: string; say: string }
  /** "Casual to strong". */
  levelWords: string
  facts: Fact[]
  /** "Doubles, Sat 26/12 19:30". */
  label: string
}

/** `label` is the whole date, `short` what people say ("Today", "Mon 28"), `word` without its number. */
export type DayView = { key: string; label: string; short: string; word: string }
/** `key` is yyyy-mm; `name` stands over the calendar, `short` beside a date on the card. */
export type MonthView = { key: string; name: string; short: string }

export type AreaView = { id: string; city: CityId; lat: number; lng: number; label: string }

export type Copy = Record<
  | 'fitOne'
  | 'fitMany'
  | 'fitSome'
  | 'soon'
  | 'soonLead'
  | 'none'
  | 'nonePartial'
  | 'nearly'
  | 'empty'
  | 'emptyBody'
  | 'failed'
  | 'failedBody'
  | 'seeAll'
  | 'join'
  | 'joinLast'
  | 'joinAsk'
  | 'people'
  | 'levelTitle'
  | 'levelFits'
  | 'levelHarder'
  | 'levelEasier'
  | 'isSport'
  | 'isNear'
  | 'isArea'
  | 'isLevel'
  | 'notSport'
  | 'notDay'
  | 'notNear'
  | 'notArea'
  | 'notPlace'
  | 'notHarder'
  | 'notEasier'
  | 'fromMe'
  | 'openFirst'
  | 'sayFit'
  | 'sayNear',
  string
>

export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''))

export type Words = {
  copy: Copy
  areas: readonly AreaView[]
  choices: Choices
  /** Distances are from the visitor, not from an area. */
  mine: boolean
  locale: string
}

export type Said = { ok: boolean; text: string; about: string }

/** What tells most first: the ball already shows the sport. */
const TELLS = ['near', 'area', 'level', 'day', 'sport']
const tells = (r: Reason) => ('is' in r ? TELLS.indexOf(r.is) : -1)

/** What the reasons need to know of a game. */
export type Told = Findable & Pick<GameView, 'sportName' | 'when'>

/** Why a game suits, and what differs, the differences first. Never a score. */
export function reasonsOf(j: Judged<Told>, { copy, areas, choices, mine, locale }: Words): Said[] {
  const { game } = j
  const sport = game.sportName.toLocaleLowerCase(locale)
  const name = (id: string | null) => areas.find((a) => a.id === id)?.label ?? ''
  const from = mine ? copy.fromMe : name(choices.area)
  const km = (n: number) => formatKm(n, locale === 'en' ? 'en-GB' : 'vi-VN')
  return [...j.no, ...[...j.yes].sort((a, b) => tells(a) - tells(b))].map((r) => {
    if ('is' in r) {
      const text = {
        sport: () => fill(copy.isSport, { sport }),
        day: () => game.when,
        near: () => fill(copy.isNear, { from, km: 'km' in r ? km(r.km) : '' }),
        area: () => fill(copy.isArea, { area: name(game.area) }),
        level: () => copy.isLevel,
      }[r.is]()
      return { ok: true, text, about: r.is }
    }
    const text = {
      sport: () => fill(copy.notSport, { sport }),
      // The date itself already stands on the card or the strip above.
      day: () => copy.notDay,
      near: () => fill(copy.notNear, { km: 'km' in r ? km(r.km) : '' }),
      area: () => fill(copy.notArea, { area: name(game.area) }),
      place: () => copy.notPlace,
      level: () => ('harder' in r && r.harder ? copy.notHarder : copy.notEasier),
    }[r.not]()
    return { ok: false, text, about: r.not }
  })
}

/** The level on a card, next to what the visitor picked. */
export function levelNow(j: Judged<GameView>, copy: Copy): GameView['level'] {
  const { level } = j.game
  if (level.kind === 'any') return level
  const off = j.no.find((r) => 'not' in r && r.not === 'level')
  if (off && 'harder' in off) {
    const label = off.harder ? copy.levelHarder : copy.levelEasier
    return { kind: off.harder ? 'stronger' : 'easier', label, say: `${label}. ${level.say}` }
  }
  return j.yes.some((r) => 'is' in r && r.is === 'level')
    ? { kind: 'fits', label: copy.levelFits, say: `${copy.levelFits}. ${level.say}` }
    : level
}

export const joinWords = (g: Pick<GameView, 'asks' | 'taken' | 'capacity'>, copy: Copy) =>
  g.asks ? copy.joinAsk : g.capacity - g.taken === 1 ? copy.joinLast : copy.join
