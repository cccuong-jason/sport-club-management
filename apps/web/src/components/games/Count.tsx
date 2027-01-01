'use client'

import { Icon } from '@/components/icons/Icon'

/** A whole number with a button on each side; it can also be typed. */
export function Count({
  id,
  value,
  onChange,
  min,
  max,
  less,
  more,
  invalid = false,
  describedBy,
}: {
  id: string
  value: number
  onChange: (n: number) => void
  min: number
  max: number
  /** The buttons' names. */
  less: string
  more: string
  invalid?: boolean
  describedBy?: string
}) {
  const fit = (n: number) => Math.min(max, Math.max(min, Math.trunc(n) || 0))
  return (
    <span className="stepper">
      <button
        type="button"
        aria-label={less}
        aria-disabled={value <= min}
        onClick={() => onChange(fit(value - 1))}
      >
        <Icon name="minus" />
      </button>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value || ''}
        placeholder="0"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(Math.max(0, Math.trunc(Number(e.target.value)) || 0))}
        onBlur={() => fit(value) !== value && onChange(fit(value))}
        className="numerals"
      />
      <button
        type="button"
        aria-label={more}
        aria-disabled={value >= max}
        onClick={() => onChange(fit(value + 1))}
      >
        <Icon name="plus" />
      </button>
    </span>
  )
}
