'use client'

import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { sportStyle } from '@/components/sport-art/SportArt'
import { ringSegments, railStops, type DeckGame } from '@/lib/games-deck'
import { MapBall } from './MapBall'

/*
 * The kick-offs as a timeline (ADR 0060): a stop is a time, a circle is one game by one host. The
 * circle's ring has a segment per place, full or open, so three circles over one time read as
 * three people's games. One tab stop; the arrow keys go from game to game and choose it.
 */
export function KickoffRail({
  games,
  current,
  onPick,
  more,
}: {
  /** Soonest first. */
  games: DeckGame[]
  current: string
  onPick: (id: string) => void
  /** The button after the last stop, when there are later games to load. */
  more: { label: string; busy: boolean; onLoad: () => void } | null
}) {
  const t = useTranslations('GamesMap.deck')
  const rail = useRef<HTMLDivElement>(null)
  const mixed = new Set(games.map((g) => g.sport)).size > 1

  // The chosen game stays in the middle of the rail, whoever chose it.
  useEffect(() => {
    const r = rail.current
    const b = r?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!r || !b) return
    const at = b.getBoundingClientRect()
    const box = r.getBoundingClientRect()
    r.scrollTo({ left: r.scrollLeft + at.left - box.left - (box.width - at.width) / 2 })
  }, [current])

  const onKey = (e: React.KeyboardEvent) => {
    const i = games.findIndex((g) => g.id === current)
    const to = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: games.length - 1,
    }[e.key]
    const next = to === undefined ? undefined : games[to]
    if (to === undefined) return
    e.preventDefault()
    if (!next) return
    onPick(next.id)
    rail.current?.querySelector<HTMLElement>(`[data-game="${next.id}"]`)?.focus()
  }

  return (
    <div ref={rail} role="group" aria-label={t('times')} onKeyDown={onKey} className="rail">
      {railStops(games).map((stop) => (
        <div key={stop.key} className="rail-stop">
          <div className="rail-games">
            {stop.games.map((g) => (
              <button
                key={g.id}
                type="button"
                data-game={g.id}
                aria-pressed={g.id === current}
                tabIndex={g.id === current ? 0 : -1}
                onClick={() => onPick(g.id)}
                style={sportStyle(g.sport)}
              >
                <Ring game={g} ball={mixed} />
                <small aria-hidden>{g.hostShort}</small>
                {/* Its name is text, not a label: the initial and the short name are part of it. */}
                <span className="sr-only">
                  {g.capacity === null
                    ? t('railTeam', { time: stop.label, host: g.host })
                    : t('railGame', {
                        time: stop.label,
                        host: g.host,
                        taken: g.taken,
                        capacity: g.capacity,
                      })}
                </span>
              </button>
            ))}
          </div>
          <i aria-hidden />
          <span aria-hidden className="rail-time">
            {stop.time}
            {stop.day && <small>{stop.day}</small>}
          </span>
        </div>
      ))}
      {more && (
        <button type="button" disabled={more.busy} onClick={more.onLoad} className="rail-more">
          {more.label}
          <ChevronRight aria-hidden className="size-4" />
        </button>
      )}
    </div>
  )
}

/** The host's initial in a ring of places; the ball too when the rail mixes sports. */
function Ring({ game: g, ball }: { game: DeckGame; ball: boolean }) {
  // A match between teams: two sides, one still to come.
  const places = g.capacity ?? 2
  const taken = g.capacity === null ? 1 : g.taken
  return (
    <span aria-hidden className="ring-places">
      <svg viewBox="0 0 52 52">
        {ringSegments(places).map((d, i) => (
          <path key={i} d={d} data-open={i >= taken || undefined} />
        ))}
      </svg>
      <b>{g.hostShort.charAt(0).toLocaleUpperCase('vi')}</b>
      {ball && <MapBall sport={g.sport} />}
    </span>
  )
}
