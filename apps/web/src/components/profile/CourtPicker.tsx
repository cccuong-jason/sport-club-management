'use client'
/* eslint-disable @next/next/no-img-element -- small versioned SVGs; next/image adds nothing */

import { useTranslations } from 'next-intl'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'

export type CourtSport = {
  id: string
  name: string
  /** Its ball, drawn by the server. */
  ball: ReactNode
  /** The sport's colours (`groundStyle`). */
  colors: CSSProperties
  lines: string
  rows: 1 | 2
  places: { id: string; label: string; icon: string; x: number; y: number }[]
  /** What is saved. */
  saved: string[]
  /** Saved, but on a card nobody else saw: teammates see it only when the player says so. */
  unshared: boolean
}

/**
 * The position on its own court, one radio group for each sport. Every group stays in the form while
 * another sport is looked at, so one button saves them all. Several saved positions choose none.
 */
export function CourtPicker({ sports }: { sports: CourtSport[] }) {
  const t = useTranslations('Profile.info')
  const [open, setOpen] = useState(sports[0]!.id)
  return (
    <div className="court-picker">
      {sports.length > 1 && (
        <RubberTrack role="group" aria-label={t('sports')} className="rubber-bar court-sports">
          {sports.map((s) => (
            <button
              key={s.id}
              type="button"
              className={RUBBER_SLOT}
              aria-pressed={s.id === open}
              onClick={() => setOpen(s.id)}
            >
              {s.ball}
              {s.name}
            </button>
          ))}
        </RubberTrack>
      )}
      {sports.map((s) => {
        const name = `position.${s.id}`
        const several = s.saved.length > 1
        return (
          <fieldset key={s.id} hidden={s.id !== open} style={s.colors}>
            <legend className="sr-only">
              {t('position')}, {s.name}
            </legend>
            <div className="court-pick" data-rows={s.rows}>
              <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden>
                <path className="court-field" d="M1.500 2.500H98.500V57.500H1.500Z" />
                <path className="court-lines" d={s.lines} />
              </svg>
              {s.places.map((p) => (
                <label
                  key={p.id}
                  className="court-place"
                  style={
                    {
                      left: `${p.x}%`,
                      top: `${p.y}%`,
                      '--wide': `${s.rows === 2 ? 32 : 94 / s.places.length}%`,
                    } as CSSProperties
                  }
                >
                  <input
                    type="radio"
                    className="sr-only"
                    name={name}
                    value={p.id}
                    defaultChecked={!several && s.saved[0] === p.id}
                  />
                  <img src={p.icon} alt="" width={86} height={86} />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
            <label className="form-check mt-1.5">
              <input type="radio" name={name} value="" defaultChecked={s.saved.length === 0} />
              {t('noPosition')}
            </label>
            {several && (
              <p className="form-note">
                {t('several', {
                  positions: s.places
                    .filter((p) => s.saved.includes(p.id))
                    .map((p) => p.label)
                    .join(', '),
                })}
              </p>
            )}
            {s.unshared && (
              <>
                <p className="form-note">{t('positionPrivate')}</p>
                <label className="form-check">
                  <input type="checkbox" name={`share.${s.id}`} value="1" />
                  {t('positionShare')}
                </label>
              </>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}
