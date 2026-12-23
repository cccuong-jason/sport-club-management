'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import type { DeckGame } from '@/lib/games-deck'

/** After the last scroll event: long enough for a swipe to come to rest on a card. */
const SETTLE_MS = 130

/** The child whose middle is nearest the middle of the strip. */
const nearest = (strip: HTMLElement) => {
  const mid = strip.scrollLeft + strip.clientWidth / 2
  let best: HTMLElement | null = null
  let gap = Infinity
  for (const c of strip.children as Iterable<HTMLElement>) {
    const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid)
    if (d < gap) {
      gap = d
      best = c
    }
  }
  return best
}

/**
 * The games one card at a time (ADR 0060), in step with the rail: a swipe chooses the card it
 * stops on, and a game chosen elsewhere brings its card to the middle.
 */
export function GameCarousel({
  games,
  current,
  onPick,
  label,
  children,
}: {
  games: DeckGame[]
  current: string
  onPick: (id: string) => void
  label: string
  children: (g: DeckGame) => ReactNode
}) {
  const strip = useRef<HTMLUListElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const first = useRef(true)
  useEffect(() => {
    const s = strip.current
    const c = s?.querySelector<HTMLElement>(`[data-card="${current}"]`)
    if (s && c && nearest(s) !== c)
      s.scrollTo({
        left: c.offsetLeft - (s.clientWidth - c.offsetWidth) / 2,
        behavior: first.current ? 'instant' : 'auto',
      })
    first.current = false
  }, [current])

  const settle = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const id = strip.current && nearest(strip.current)?.dataset.card
      if (id && id !== current) onPick(id)
    }, SETTLE_MS)
  }

  return (
    <ul ref={strip} aria-label={label} onScroll={settle} className="carousel">
      {games.map((g) => (
        <li
          key={g.id}
          data-card={g.id}
          aria-current={g.id === current || undefined}
          onClick={() => g.id !== current && onPick(g.id)}
        >
          {children(g)}
        </li>
      ))}
    </ul>
  )
}
