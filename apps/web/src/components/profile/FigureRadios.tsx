'use client'

import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import type { FigureChoice } from '@/components/art/figures'

export type FigurePicture = Omit<FigureChoice, 'who' | 'figure'> & {
  /** Null: the neutral figure. */
  figure: number | null
  picture: ReactNode
}

/**
 * Who stands for the viewer on their own pages (ADR 0065): pictures to choose from. The labels are
 * for screen readers and say the shirt and what is in the hand, nothing about anybody's body. What
 * is on record is chosen; without one it is the neutral figure, never a guess.
 */
export function FigureRadios({
  figures,
  value,
  onChange,
  legend,
}: {
  figures: readonly FigurePicture[]
  value: number | null
  onChange: (figure: number | null) => void
  legend: string
}) {
  const t = useTranslations('Profile.figure')
  return (
    <fieldset className="figures">
      <legend className="sr-only">{legend}</legend>
      {figures.map((f) => (
        <label key={f.figure ?? 0}>
          <input
            type="radio"
            name="figure"
            className="sr-only"
            checked={value === f.figure}
            onChange={() => onChange(f.figure)}
          />
          {f.picture}
          <span className="sr-only">
            {f.figure === null
              ? t('neutral')
              : t('label', { number: f.figure, kit: f.kit, thing: f.thing })}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
