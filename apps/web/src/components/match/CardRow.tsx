'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/** A row of cards (`.card-row`, styles/game-card.css). With a mouse the cards tilt (tilt.ts). */
export function CardRow({ label, children }: { label?: string; children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const el = row.current
    if (!el || !matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches)
      return
    let stop: (() => void) | undefined
    let gone = false
    const start = () =>
      void import('./tilt').then(
        ({ tilt }) => {
          if (!gone) stop = tilt(el)
        },
        () => {},
      )
    el.addEventListener('pointerenter', start, { once: true })
    return () => {
      gone = true
      el.removeEventListener('pointerenter', start)
      stop?.()
    }
  }, [])
  return (
    <ul ref={row} aria-label={label} className="card-row">
      {children}
    </ul>
  )
}
