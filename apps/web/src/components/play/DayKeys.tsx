'use client'

import type { KeyboardEvent, ReactNode } from 'react'

const STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
}

/** The arrow keys walk the days of a month sheet, Home and End its ends, Page Up and Down turn it. */
export function DayKeys({ children }: { children: ReactNode }) {
  const walk = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const at = (e.target as HTMLElement).closest<HTMLElement>('[data-day]')
    if (!at) return
    const days = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-day]')]
    const i = days.indexOf(at)
    const to =
      e.key === 'Home'
        ? days[0]
        : e.key === 'End'
          ? days.at(-1)
          : e.key in STEPS
            ? days[i + STEPS[e.key]!]
            : null
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      const side = e.key === 'PageUp' ? 'left' : 'right'
      const sheet = e.currentTarget.closest('.month-sheet, .schedule, [data-month-sheet]')
      return sheet?.querySelector<HTMLElement>(`[data-turn='${side}']`)?.click()
    }
    if (to === null) return
    e.preventDefault()
    to?.focus()
  }
  return <div onKeyDown={walk}>{children}</div>
}
