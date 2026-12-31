import type { getTranslations } from 'next-intl/server'
import type { GamePosition, HostReliability } from '@scm/contract'
import type { MatchCardData } from './data'

/*
 * A card's facts in words. Pure, so the server card and the create form's live preview say the
 * same thing.
 */

export type MatchT = Awaited<ReturnType<typeof getTranslations<'Match'>>>

type Levelled = Pick<MatchCardData, 'levelMin' | 'levelMax' | 'levelGap'>

/** Next to the viewer's level when it is known, else the game's own. */
export type LevelKind = 'fits' | 'stronger' | 'easier' | 'any' | 'range'

export function levelKind({ levelMin, levelMax, levelGap }: Levelled): LevelKind {
  if (levelMin <= 1 && levelMax >= 5) return 'any'
  if (levelGap === null) return 'range'
  return levelGap === 0 ? 'fits' : levelGap > 0 ? 'stronger' : 'easier'
}

const levelNumbers = ({ levelMin: min, levelMax: max }: Levelled, t: MatchT) =>
  min === max ? String(min) : t('card.level.range', { min, max })

/** The mark's words and its whole sentence (`LevelMark`). */
export function levelOf(d: Levelled, t: MatchT): { kind: LevelKind; label: string; say: string } {
  const kind = levelKind(d)
  const scale =
    d.levelMin === d.levelMax
      ? t('card.level.one', { min: d.levelMin })
      : t('card.level.span', { min: d.levelMin, max: d.levelMax })
  const gap = Math.abs(d.levelGap ?? 0)
  const say = t(`card.level.say.${kind}`, { scale, gap })
  return {
    kind,
    label: kind === 'range' ? levelNumbers(d, t) : t(`card.level.${kind}`),
    // The sentence may start with the scale, which is written to stand inside one.
    say: say.charAt(0).toLocaleUpperCase() + say.slice(1),
  }
}

/** The level inside a sentence: "fits you", "level 2–4". */
export function levelPhrase(d: Levelled, t: MatchT): string {
  const kind = levelKind(d)
  return kind === 'range'
    ? t('card.level.phrase', { level: levelNumbers(d, t) })
    : t(kind === 'any' ? 'card.level.say.any' : `card.level.${kind}`).toLocaleLowerCase()
}

/** For whom a game is, in one sentence, and how that compares with the viewer's own level. */
export function sayOf(
  d: Levelled & {
    /** In words, as it stands in a sentence. */
    sport: string
    /** The positions still wanted, in words. */
    wanted: readonly string[]
  },
  t: Awaited<ReturnType<typeof getTranslations<'Lead.game'>>>,
  locale: string,
): string {
  const { levelMin: min, levelMax: max } = d
  const kind = levelKind(d)
  const level =
    kind === 'any'
      ? t('levelAny')
      : min === max
        ? t('levelOne', { min })
        : t('levelRange', { min, max })
  const say =
    d.wanted.length > 0
      ? t('cardWanted', {
          sport: d.sport,
          level,
          wanted: new Intl.ListFormat(locale, { type: 'conjunction' }).format(d.wanted),
        })
      : t('cardSay', { sport: d.sport, level })
  return kind === 'any' || kind === 'range' ? say : `${say} ${t(kind)}`
}

export type Fact = {
  label: string
  value: string
  /** Everything, where the value is cut. */
  say?: string
}

/**
 * The facts beside the level: the kind of game, then the positions still wanted (two at most),
 * else the host's record when there is one, else nothing. A new host has no record to show, and
 * "players wanted" is not said twice.
 */
export function factsOf(
  d: {
    /** The kind of game in words, and whether it only says that players are wanted. */
    kind: string
    fillIn: boolean
    openPositions: readonly GamePosition[]
    hostReliability: HostReliability | null
  },
  t: MatchT,
): Fact[] {
  const kind = { label: t('card.format'), value: d.kind }
  if (d.openPositions.length > 0) {
    const names = d.openPositions.map((p) => t(`positions.${p}`))
    const wanted = {
      label: t('card.wanted'),
      value: names.slice(0, 2).join(', '),
      say: names.length > 2 ? names.join(', ') : undefined,
    }
    return d.fillIn ? [wanted] : [kind, wanted]
  }
  const h = d.hostReliability
  if (!h || h.kind === 'new') return [kind]
  const value =
    h.kind === 'rate'
      ? t('card.host.onTime', { percent: h.percent })
      : t('card.host.neverCancelled')
  return [kind, { label: t('card.host.label'), value }]
}

/** The letter in a person's circle. */
export const initialOf = (name: string) => (name.trim()[0] ?? '?').toLocaleUpperCase()
