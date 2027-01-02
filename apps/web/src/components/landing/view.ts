import { formatKm } from '@/lib/distance'
import type { Choices, CityId, Findable, Judged, Reason } from '@/lib/finder'

/*
 * What the landing and the end of the first questions say about a game (ADR 0063, 0064). The server writes every sentence that
 * belongs to a game (`finder-view.ts`) and hands over the few that depend on a choice as templates,
 * so the page needs no translation code. Pure, for both sides.
 */

export type GameView = Findable & {
  sportName: string
  time: string
  /** "Tonight", "Sat 26/12". */
  when: string
  /** The district in the visitor's language. */
  district: string | null
  /** The ward it is in, in the visitor's language. */
  place?: string | null
  /** Places left. */
  left: number
  /** The host answers every request. */
  asks: boolean
}

/** `label` is the whole date, `short` what people say ("Today", "Mon 28"), `top` what stands over its number. */
export type DayView = { key: string; label: string; short: string; top: string }

export type AreaView = {
  id: string
  city: CityId
  lat: number
  lng: number
  label: string
  /** The province it is in, by the app's own id ("ha-noi"). */
  province?: string
}
export type ProvinceView = AreaView & { province: string }

/** Where a game stands: codes, and the ward's name. */
export type Placed = { ward: string; province: string; place: string }

export type Copy = Record<
  | 'join'
  | 'joinAsk'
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
  | 'fromMe',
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

/** The game the team scene speaks of: one that really lacks one player, the shown one before the others. */
export const lacksOne = <G extends { left: number }>(shown: G | null, games: readonly G[]) =>
  [...(shown ? [shown] : []), ...games].find((g) => g.left === 1) ?? null

/** Where a game is, in words, as far as a visitor may know it. */
export const areaOf = (g: GameView, areas: readonly AreaView[], copy: Copy): string =>
  g.place ?? areas.find((a) => a.id === g.area)?.label ?? g.district ?? copy.notPlace
