'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState, type ReactNode } from 'react'
import { CardRow } from '@/components/match/CardRow'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { suggest, type Candidate } from '@/lib/suggest'
import { useOrigin } from '@/lib/viewer-position'

const SPORT_KEY = 'scm-sport'

/**
 * Home's suggestions (ADR 0062): the server drew the cards, the device picks three by sport,
 * level and distance, so nobody is told where the player is. Someone with no team and no game has
 * no sport on record: they pick one here, kept in this browser.
 */
export function Suggested({
  games,
  sports,
  pick,
}: {
  games: (Candidate & { card: ReactNode })[]
  /** The sports the player's teams and games are about. */
  sports: string[]
  /** The sports to choose from; null when their own are known. */
  pick: { id: string; label: string }[] | null
}) {
  const t = useTranslations('Home.suggested')
  const from = useOrigin()?.at ?? null
  const [chosen, setChosen] = useState<string | null>(null)
  const asks = pick !== null
  useEffect(() => {
    try {
      if (asks) setChosen(localStorage.getItem(SPORT_KEY))
    } catch {
      // Storage is blocked: the choice lasts as long as the page.
    }
  }, [asks])
  // What was shown before a join stays shown: see `suggest`.
  const [kept, setKept] = useState<string[]>([])
  const own = asks ? (chosen ? [chosen] : []) : sports
  const shown = suggest(games, { sports: own, from, kept })
  const ids = shown.map((g) => g.id).join()
  useEffect(() => setKept(ids ? ids.split(',') : []), [ids])

  const choose = (id: string) => {
    setChosen(id)
    try {
      localStorage.setItem(SPORT_KEY, id)
    } catch {
      // As above.
    }
  }

  return (
    <>
      {pick && (
        <div role="group" aria-label={t('sport')} className="sport-choice">
          <span aria-hidden>{t('sport')}</span>
          <div>
            {pick.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={chosen === s.id}
                onClick={() => choose(s.id)}
                style={sportStyle(s.id)}
              >
                <SportBall sport={s.id} size={44} />
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {shown.length > 0 ? (
        <CardRow label={t('title')}>
          {shown.map((g) => (
            <li key={g.id}>{g.card}</li>
          ))}
        </CardRow>
      ) : (
        <p className="rounded-panel bg-surface px-5 py-5">{t('none')}</p>
      )}
    </>
  )
}
