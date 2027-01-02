'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { addCounts, type SportCount } from '@/lib/games-deck'
import { inBox, type LatLng, type MapBox } from '@/lib/map-box'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { MapBall } from './MapBall'

/*
 * The sport filter, one dock on the map: those with games first, the others dimmed; a phone keeps the
 * others behind "Other sports". Each is a plain link (`a[data-nav="sport"]`): it works without JavaScript,
 * and the shell turns a click into a soft navigation that keeps the map's view. The numbers count the
 * games in view, whatever sport is chosen.
 */
export default function SportDock({
  sports,
  current,
  tally,
  view,
  atLeast,
  inert,
}: {
  /** The links from the server: a sport id (null for all) and where it leads. */
  sports: { id: string | null; href: string; label: string }[]
  current: string | null
  /** Games per sport at every place, and the box to count in (null: all of them). */
  tally: { at: LatLng; sports: SportCount[] }[]
  view: MapBox | null
  /** The counts stopped at the map's limit. */
  atLeast: boolean
  /** The sheet lies over it. */
  inert: boolean
}) {
  const t = useTranslations('GamesMap')
  const [every, setEvery] = useState(false)
  const counts = addCounts(tally.filter((p) => !view || inBox(view, p.at)).map((p) => p.sports))
  const of = new Map(counts.map((c) => [c.sport, c.count]))
  const all = counts.reduce((n, c) => n + c.count, 0)
  const countOf = (id: string | null) => (id === null ? Infinity : (of.get(id) ?? 0))
  const inOrder = [...sports].sort((a, b) => countOf(b.id) - countOf(a.id) || 0)
  const rest = inOrder.some((s) => countOf(s.id) === 0 && s.id !== current)
  return (
    <nav
      aria-label={t('sports.label')}
      inert={inert}
      data-every={every || undefined}
      className="sport-dock"
    >
      {/* With every sport it may have to scroll: then a finger scrolls it. */}
      <RubberTrack as="ul" touch={every ? undefined : 'y'}>
        {inOrder.map((s) => {
          const n = s.id === null ? all : countOf(s.id)
          const on = current === s.id
          return (
            <li key={s.id ?? 'all'} data-none={(n === 0 && !on && s.id !== null) || undefined}>
              <a
                href={s.href}
                data-nav="sport"
                className={RUBBER_SLOT}
                aria-current={on ? 'page' : undefined}
              >
                {s.id !== null && <MapBall sport={s.id} />}
                <span>{s.label}</span>
                {(n > 0 || s.id === null) && (
                  <small aria-hidden>
                    {n}
                    {atLeast && n > 0 && '+'}
                  </small>
                )}
                <span className="sr-only">
                  , {atLeast ? t('deck.gamesAtLeast', { count: n }) : t('deck.games', { count: n })}
                </span>
              </a>
            </li>
          )
        })}
        {rest && !every && (
          <li className="sport-dock-more">
            <button type="button" onClick={() => setEvery(true)}>
              <b aria-hidden>+</b>
              {t('sports.more')}
            </button>
          </li>
        )}
      </RubberTrack>
    </nav>
  )
}
