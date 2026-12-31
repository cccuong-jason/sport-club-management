'use client'

import { useTranslations } from 'next-intl'
import { useMemo, type ReactNode } from 'react'
import { reasonsOf, type AreaView, type Copy, type Told } from '@/components/landing/view'
import { CardRow } from '@/components/match/CardRow'
import { Link } from '@/i18n/routing'
import { findGames, newGameQuery, NO_CHOICES, type FinderSport, type LevelId } from '@/lib/finder'
import { useOrigin } from '@/lib/viewer-position'

const SHOWN = 3

/** The soonest three, with one of each sport they play before a second of any. */
function pickThree<J extends { game: { sport: string } }>(fit: readonly J[]): J[] {
  const first = fit.filter((j, i) => fit.findIndex((k) => k.game.sport === j.game.sport) === i)
  const picked = [...first, ...fit.filter((j) => !first.includes(j))].slice(0, SHOWN)
  return fit.filter((j) => picked.includes(j))
}

/**
 * The end of the first questions (ADR 0064): up to three real games. The server drew the cards; the
 * device picks, because only it knows where the player is. One that differs says how.
 */
export function WelcomeGames({
  games,
  sports,
  level,
  areas,
  copy,
  name,
  locale,
  figure,
  offer,
}: {
  games: (Told & { card: ReactNode })[]
  sports: FinderSport[]
  level: LevelId | null
  areas: AreaView[]
  copy: Copy
  name: string
  locale: string
  /** The player, dressed. */
  figure: ReactNode
  /** The player card, for who has none. */
  offer: ReactNode
}) {
  const t = useTranslations('Welcome.games')
  const origin = useOrigin()
  const { shown, fits, words } = useMemo(() => {
    const area = areas.find((a) => a.id === origin?.id) ?? null
    const me = origin && !area ? origin.at : null
    const choices = { ...NO_CHOICES, area: area?.id ?? null, level }
    const found = findGames(games, null, {
      choices,
      me,
      areas,
      sports: sports.length ? sports : undefined,
    })
    const fit = pickThree(found.fit)
    return {
      shown: [...fit, ...found.near.slice(0, SHOWN - fit.length)],
      fits: fit.length > 0,
      words: { copy, areas, choices, mine: me !== null, locale },
    }
  }, [games, sports, level, areas, copy, locale, origin])

  // Never the area: a link is fetched ahead, and the area stays on this device (ADR 0062).
  const open = `/games/new${newGameQuery({ ...NO_CHOICES, sport: sports[0] ?? null, level })}`
  const title = shown.length === 0 ? t('none') : fits ? t('fit', { name }) : t('near')
  const some = shown.length > 0
  return (
    <>
      <header className="stage welcome-done" data-drawn data-stage>
        {figure}
        <div className="stage-words">
          <h1 className="stage-title">{title}</h1>
        </div>
      </header>
      {some && (
        <section aria-label={t('list')} className="welcome-games">
          <CardRow label={t('list')}>
            {shown.map((j) => {
              const off = reasonsOf(j, words).filter((r) => !r.ok)
              return (
                <li key={j.game.id} data-fits={off.length === 0 || undefined}>
                  {off.length > 0 && (
                    <p className="welcome-off">{off.map((r) => r.text).join(', ')}</p>
                  )}
                  {j.game.card}
                </li>
              )
            })}
          </CardRow>
        </section>
      )}
      <div className="welcome-foot">
        <section aria-labelledby="open-own" className="panel">
          <h2 id="open-own" className="panel-title">
            {t('open')}
          </h2>
          <p className="panel-text">{t(some ? 'openBody' : 'noneBody')}</p>
          <Link href={open} className={some ? 'btn btn-secondary btn-small' : 'btn btn-primary'}>
            {t('open')}
          </Link>
        </section>
        {offer}
        <p className="welcome-on">
          <Link href="/home" className={some ? 'btn btn-primary' : 'btn btn-quiet'}>
            {t('home')}
          </Link>
          {some && (
            <Link href="/games" className="btn btn-secondary">
              {t('all')}
            </Link>
          )}
        </p>
      </div>
    </>
  )
}
