import type { getTranslations } from 'next-intl/server'
import type { MatchCardData } from './data'

/*
 * A card's facts in words. Pure, so the server card and the create form's live preview say the
 * same thing.
 */

export type MatchT = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/** The level next to the viewer's (or their team's) when it is known, else the game's own. */
export function levelText(
  d: Pick<MatchCardData, 'levelMin' | 'levelMax' | 'levelGap'>,
  t: MatchT,
): string {
  const gap = d.levelGap
  if (gap === 0) return t('card.level.fits')
  if (d.levelMin <= 1 && d.levelMax >= 5) return t('card.level.any')
  if (gap !== null)
    return gap > 0
      ? t(gap === 1 ? 'card.level.bitAbove' : 'card.level.above')
      : t(gap === -1 ? 'card.level.bitBelow' : 'card.level.below')
  return d.levelMin === d.levelMax
    ? String(d.levelMin)
    : t('card.level.range', { min: d.levelMin, max: d.levelMax })
}

/** The level inside a sentence: "your level", "level 2 to 4". */
export function levelPhrase(d: Parameters<typeof levelText>[0], t: MatchT): string {
  const text = levelText(d, t)
  return (/\d/.test(text) ? `${t('card.level.label')} ${text}` : text).toLocaleLowerCase()
}

/** "90 min"; null when the end is not known or not after the start. */
export function durationText(startsAt: Date, endsAt: Date | null, t: MatchT): string | null {
  const minutes = endsAt ? Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000) : 0
  return minutes > 0 ? t('duration.minutes', { minutes }) : null
}

/** The letter in the host's circle. */
export const initialOf = (name: string) => (name.trim()[0] ?? '?').toLocaleUpperCase()
