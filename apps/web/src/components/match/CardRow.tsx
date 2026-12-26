'use client'

import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

/** With a mouse the cards in a row tilt (tilt.ts, loaded when the mouse first enters it). */
export function useTilt(row: RefObject<HTMLElement | null>) {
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
  }, [row])
}

/** A row of cards (`.card-row`, styles/game-card.css). */
export function CardRow({ label, children }: { label?: string; children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null)
  useTilt(row)
  return (
    <ul ref={row} aria-label={label} className="card-row">
      {children}
    </ul>
  )
}
