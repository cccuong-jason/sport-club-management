import type { CSSProperties } from 'react'
import { useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
import { SportBall } from '@/components/sport-art/SportArt'

/**
 * Where one is in a few steps: the ball of the chosen sport rolls to the current one, finished ones are
 * ticks that lead back. "Step 3 of 5" stands in words above it (`stepOf`).
 */
export function Steps({
  names,
  current,
  sport,
  onGo,
}: {
  /** Each step's name, in order. */
  names: readonly string[]
  /** From 0. */
  current: number
  sport: string | null
  onGo: (step: number) => void
}) {
  const t = useTranslations('Match')
  return (
    <nav
      aria-label={t('steps.label')}
      className="steps"
      style={{ '--n': names.length, '--at': current } as CSSProperties}
    >
      <ol>
        {names.map((name, i) => (
          <li key={name} aria-current={i === current ? 'step' : undefined}>
            {i < current ? (
              <button type="button" onClick={() => onGo(i)}>
                <Icon name="check" upright />
                <span className="sr-only">{t('steps.done', { name })}</span>
              </button>
            ) : (
              <span className="sr-only">{name}</span>
            )}
          </li>
        ))}
      </ol>
      <span aria-hidden className="steps-ball">
        {sport ? <SportBall sport={sport} size={38} /> : <Icon name="ball" upright />}
      </span>
    </nav>
  )
}
