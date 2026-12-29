'use client'

import { useTranslations } from 'next-intl'
import { addCounts, type SportCount } from '@/lib/games-deck'
import { inBox, type LatLng, type MapBox } from '@/lib/map-box'
import { MapBall } from './MapBall'

/*
 * The sport filter as a row of balls (ADR 0060). Each is a plain link (`a[data-nav="sport"]`):
 * it works without JavaScript, and the shell turns a click into a soft navigation that keeps the
 * map's view. The numbers count the games in view, whatever sport is chosen.
 */
export default function SportRow({
  sports,
  current,
  tally,
  view,
  atLeast,
}: {
  /** The links from the server: a sport id (null for all) and where it leads. */
  sports: { id: string | null; href: string; label: string }[]
  current: string | null
  /** Games per sport at every place, and the box to count in (null: all of them). */
  tally: { at: LatLng; sports: SportCount[] }[]
  view: MapBox | null
  /** The counts stopped at the map's limit. */
  atLeast: boolean
}) {
  const t = useTranslations('GamesMap')
  const counts = addCounts(tally.filter((p) => !view || inBox(view, p.at)).map((p) => p.sports))
  const of = new Map(counts.map((c) => [c.sport, c.count]))
  const all = counts.reduce((n, c) => n + c.count, 0)
  return (
    <nav aria-label={t('sports.label')} className="sport-row">
      <ul>
        {sports.map((s) => {
          const n = s.id === null ? all : (of.get(s.id) ?? 0)
          const on = current === s.id
          return (
            <li key={s.id ?? 'all'}>
              <a href={s.href} data-nav="sport" aria-current={on ? 'page' : undefined}>
                {s.id !== null && <MapBall sport={s.id} />}
                <span>
                  {s.label}{' '}
                  <small aria-hidden>
                    {n}
                    {atLeast && n > 0 && '+'}
                  </small>
                </span>
                <span className="sr-only">
                  , {atLeast ? t('deck.gamesAtLeast', { count: n }) : t('deck.games', { count: n })}
                </span>
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
