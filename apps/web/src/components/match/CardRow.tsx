'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/**
 * A row of cards (`.card-row`, styles/sport-art.css). It marks each card once with `data-in` when
 * it comes into view; the ball then drops, in CSS, and only where motion is welcome.
 */
export function CardRow({ label, children }: { label?: string; children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const cards = [...(row.current?.querySelectorAll<HTMLElement>('.match-card') ?? [])]
    const io = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries)
          if (isIntersecting) {
            target.setAttribute('data-in', '')
            io.unobserve(target)
          }
      },
      { threshold: 0.35 },
    )
    cards.forEach((card, i) => {
      card.style.setProperty('--n', String(i % 4))
      if (!card.hasAttribute('data-in')) io.observe(card)
    })
    return () => io.disconnect()
  }, [children])
  return (
    <ul ref={row} aria-label={label} className="card-row">
      {children}
    </ul>
  )
}
