import type { getTranslations } from 'next-intl/server'
import type { HostReliability } from '@scm/contract'
import { isTeamMatch, type MatchCardData } from './data'

/*
 * The card's facts in words. Pure, so the server card and the create form's live preview say the
 * same thing.
 */

export type MatchT = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/** The host and whether they keep what they post: "Lan, shows up 96%". */
export const hostText = (host: string, h: HostReliability, t: MatchT) =>
  h.kind === 'rate'
    ? t('card.host.onTime', { host, percent: h.percent })
    : t(`card.host.${h.kind === 'new' ? 'new' : 'neverCancelled'}`, { host })

/** The level in words, next to the viewer's own when it is known. */
export function levelText(
  d: Pick<MatchCardData, 'levelMin' | 'levelMax' | 'levelGap' | 'format'>,
  t: MatchT,
): string {
  if (d.levelMin <= 1 && d.levelMax >= 5) return t('card.level.any')
  const gap = d.levelGap
  if (gap === 0) return t(isTeamMatch(d) ? 'card.level.fitsTeam' : 'card.level.fits')
  if (gap !== null) {
    if (gap > 0) return t(gap === 1 ? 'card.level.bitAbove' : 'card.level.above')
    return t(gap === -1 ? 'card.level.bitBelow' : 'card.level.below')
  }
  return d.levelMin === d.levelMax
    ? t('card.level.one', { band: d.levelMin })
    : t('card.level.range', { min: d.levelMin, max: d.levelMax })
}
