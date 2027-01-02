'use client'

import { useTranslations } from 'next-intl'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { saveSport } from '@/app/[locale]/welcome/actions'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { SportBall } from '@/components/sport-art/SportArt'
import { suggest, type Candidate } from '@/lib/suggest'
import { useOrigin } from '@/lib/viewer-position'

/** Where the pick lived before accounts kept it (ADR 0064): moved there once, then gone. */
const OLD_KEY = 'scm-sport'

/**
 * Home's suggestions (ADR 0062): the server drew the games, the device picks four by sport,
 * level and distance, so nobody is told where the player is. Someone with no team and no game has
 * no sport on record: they pick one here, and their account keeps it (ADR 0064).
 */
export function Suggested({
  games,
  sports,
  pick,
  empty,
  all,
}: {
  /** `card` where it is the best fit, `row` in the list beside it. */
  games: (Candidate & { card: ReactNode; row: ReactNode })[]
  /** The sports the player's teams and games are about. */
  sports: string[]
  /** The sports to choose from; null when their own are known. */
  pick: { id: string; label: string }[] | null
  /** In place of the games when none has a place left. */
  empty: ReactNode
  /** The way to all games, under the list. */
  all: ReactNode
}) {
  const t = useTranslations('Home.suggested')
  const from = useOrigin()?.at ?? null
  const [chosen, setChosen] = useState<string | null>(null)
  const asks = pick !== null
  useEffect(() => {
    try {
      const old = localStorage.getItem(OLD_KEY)
      if (!old) return
      if (asks) setChosen(old)
      void (asks ? saveSport(old) : Promise.resolve({ ok: true })).then(
        (r) => r.ok && localStorage.removeItem(OLD_KEY),
        () => {},
      )
    } catch {
      // Storage is blocked: there is nothing to move.
    }
  }, [asks])
  // What was shown before a join stays shown: see `suggest`.
  const [kept, setKept] = useState<string[]>([])
  const own = asks ? (chosen ? [chosen] : []) : sports
  const shown = suggest(games, { sports: own, from, kept })
  const [first, ...rest] = shown
  const ids = shown.map((g) => g.id).join()
  useEffect(() => setKept(ids ? ids.split(',') : []), [ids])

  const choose = (id: string) => {
    setChosen(id)
    // Not saved, the choice still lasts as long as the page.
    void saveSport(id).catch(() => {})
  }

  return (
    <>
      {pick && (
        <div role="group" aria-label={t('sport')} className="sport-choice">
          <span aria-hidden>{t('sport')}</span>
          <RubberTrack>
            {pick.map((s) => (
              <button
                key={s.id}
                type="button"
                className={RUBBER_SLOT}
                aria-pressed={chosen === s.id}
                onClick={() => choose(s.id)}
              >
                <SportBall sport={s.id} size={44} />
                {s.label}
              </button>
            ))}
          </RubberTrack>
        </div>
      )}
      {first ? (
        <div className="suggested" data-alone={rest.length === 0 || undefined}>
          {/* Keyed: a card that moved here plays no other game's join. */}
          <Fragment key={first.id}>{first.card}</Fragment>
          <div className="panel">
            {rest.length > 0 && (
              <>
                <h3>{t('others')}</h3>
                <ul className="game-list">
                  {rest.map((g) => (
                    <Fragment key={g.id}>{g.row}</Fragment>
                  ))}
                </ul>
              </>
            )}
            {all}
          </div>
        </div>
      ) : (
        empty
      )}
    </>
  )
}
