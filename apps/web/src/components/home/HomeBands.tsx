import { getTranslations } from 'next-intl/server'
import { Wordmark } from '@/components/brand/Logo'
import { lookOf } from '@/components/brand/look'
import { Player } from '@/components/brand/Player'
import { SportBall } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { STREAK_SPOTS } from '@/lib/last-match'
import { sportArt } from '@/lib/sport-art'

/*
 * Home's two coloured bands (ADR 0061), drawn by the server. They only say what is recorded: a
 * result both teams confirmed, and the player's own streak of confirmed matches. The drawings
 * beside the words are decoration.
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

/** The last match on the left, the streak on the right; either may be missing. */
export async function LastMatchBand({
  last,
  streak,
  sport,
}: {
  last: LastMatch | null
  streak: { count: number; line: string } | null
  /** Whose ball the row shows; without a render of it the words stand alone. */
  sport: string | null
}) {
  if (!last && !streak) return null
  const t = await getTranslations('Home.band')
  const Title = last ? 'h3' : 'h2'
  return (
    <section
      className="band band-last bleed"
      data-stage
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
      <div className="band-player">
        {/* A lost match stands calmly; on tomato the kit is cream. */}
        <Player
          sport={last?.outcome === 'lost' ? null : sport}
          move={last?.outcome === 'lost' ? 'stand' : 'play'}
          kit="cream"
          worn
        />
      </div>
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
    </section>
  )
}

/** The last line-up of the page: every place taken but one. */
const LINE = [0, 1, 2, null, 3, 4, 5]

/** The end of Home: one player short, and the way to post a game. */
export async function ClosingBand() {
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
      <div className="band-line" aria-hidden>
        {LINE.map((seed, i) => (
          <Player
            key={i}
            sport={null}
            move="stand"
            kit={seed === null ? 'tomato' : 'cream'}
            worn={seed !== null}
            look={lookOf(seed ?? 0)}
            still
            className={seed === null ? 'player-ghost' : undefined}
          />
        ))}
      </div>
      <Wordmark className="band-mark" />
    </section>
  )
}
