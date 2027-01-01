'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { CreateClubForm } from './CreateClubForm'
import { SearchClubForm } from './SearchClubForm'

type Mode = 'join' | 'create'

/** Two ways to a team, then the form of the one they chose, under its own heading. */
export function OnboardingOptions({
  initial,
  pictures,
}: {
  initial: Mode | null
  /** Drawn by the server, so the drawings stay out of the bundle. */
  pictures: Record<Mode, ReactNode>
}) {
  const [mode, setMode] = useState(initial)
  const last = useRef<Mode | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<Partial<Record<Mode, HTMLButtonElement | null>>>({})
  const t = useTranslations('Onboarding.options')

  // The keyboard follows: to the form's heading, and back to the choice it came from.
  useEffect(() => {
    if (mode) heading.current?.focus()
    else if (last.current) buttons.current[last.current]?.focus()
    last.current = mode
  }, [mode])

  if (mode)
    return (
      <section aria-labelledby="way" className="panel team-form">
        <h2 id="way" ref={heading} tabIndex={-1} className="panel-title focus:outline-none">
          {t(mode === 'join' ? 'player' : 'manager')}
        </h2>
        <p className="panel-say mb-4">{t(mode === 'join' ? 'joinSay' : 'createSay')}</p>
        {mode === 'join' ? (
          <SearchClubForm onBack={() => setMode(null)} />
        ) : (
          <CreateClubForm onBack={() => setMode(null)} />
        )}
      </section>
    )
  return (
    <div className="team-ways">
      {(['join', 'create'] as const).map((way) => (
        <button
          key={way}
          type="button"
          ref={(el) => {
            buttons.current[way] = el
          }}
          onClick={() => setMode(way)}
        >
          {pictures[way]}
          <b className="panel-title">{t(way === 'join' ? 'player' : 'manager')}</b>
          <span className="panel-text">{t(way === 'join' ? 'playerHint' : 'managerHint')}</span>
        </button>
      ))}
    </div>
  )
}
