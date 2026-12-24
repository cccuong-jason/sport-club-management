import type { ReactNode } from 'react'
import { getTranslations } from 'next-intl/server'
import { SportBall } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { STREAK_SPOTS } from '@/lib/last-match'
import { sportArt } from '@/lib/sport-art'

/*
 * Home's two coloured bands (ADR 0061), drawn by the server. They only say what is recorded: a
 * result both teams confirmed, and the player's own streak of confirmed matches.
 */

/** Who is asked for: the shape of the thing, dashed. */
const ASK = 'M-7 -5C-7 -14 8 -14 8 -5C8 1 0 1 0 8M0 17V17.1'

export type LastMatch = {
  outcome: 'won' | 'drew' | 'lost'
  score: string
  teams: string
  /** The rating page, while the player can still rate a teammate. */
  rateHref: string | null
}

/** Where a band's artwork goes (decoration). Without any the band stands as it is. */
function BandArt({ children }: { children: ReactNode }) {
  return children ? (
    <div className="band-art" aria-hidden data-art>
      {children}
    </div>
  ) : null
}

/** The last match on the left, the streak on the right; either may be missing. */
export async function LastMatchBand({
  last,
  streak,
  sport,
  art,
}: {
  last: LastMatch | null
  streak: { count: number; line: string } | null
  /** Whose ball the row shows; without a render of it the words stand alone. */
  sport: string | null
  art?: ReactNode
}) {
  if (!last && !streak) return null
  const t = await getTranslations('Home.band')
  const Title = last ? 'h3' : 'h2'
  return (
    <section
      className="band band-last bleed"
      data-band="last"
      data-both={(last && streak) || undefined}
      aria-label={t('label')}
    >
      {last && (
        <div>
          <h2 className="band-title">{t(last.outcome)}</h2>
          <p className="band-score" data-score>
            {last.score}
          </p>
          <p className="band-teams">{last.teams}</p>
          {last.rateHref && (
            <Link href={last.rateHref} className="btn btn-ink">
              {t('rate')}
            </Link>
          )}
        </div>
      )}
      {streak && (
        <div className="band-streak" data-streak={streak.count}>
          <Title>{t('streak', { count: streak.count })}</Title>
          <p className="mt-1">{streak.line}</p>
          {sport && sportArt(sport).ball && (
            <div className="band-balls" aria-hidden>
              {Array.from({ length: Math.min(streak.count, STREAK_SPOTS - 1) }, (_, i) => (
                <SportBall key={i} sport={sport} size={96} />
              ))}
              <svg viewBox="-50 -50 100 100" className="next-ball" data-next-ball>
                <circle r={46} strokeDasharray="7.6 6.85" />
                <path d={ASK} />
              </svg>
            </div>
          )}
        </div>
      )}
      <BandArt>{art}</BandArt>
    </section>
  )
}

/** The end of Home: one player short, and the way to post a game. */
export async function ClosingBand({ art }: { art?: ReactNode }) {
  const t = await getTranslations('Home.closing')
  return (
    <section className="band band-close bleed" data-band="close" aria-labelledby="closing">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
        <h2 id="closing" className="band-title">
          {t('title')}
        </h2>
        <Link href="/games/new" className="btn">
          {t('post')}
        </Link>
      </div>
      <BandArt>{art}</BandArt>
    </section>
  )
}
