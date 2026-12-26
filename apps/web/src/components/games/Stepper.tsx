'use client'

import { Icon } from '@/components/icons/Icon'
import { useRef } from 'react'

/**
 * A whole number with a button on each side. The number stays a plain field: it can be typed, and
 * the form reads it like any other.
 */
export function Stepper({
  id,
  min,
  max,
  defaultValue,
  less,
  more,
  small = false,
  describedBy,
}: {
  /** The field's id and name. */
  id: string
  min: number
  max: number
  defaultValue: number
  /** The buttons' names. */
  less: string
  more: string
  small?: boolean
  describedBy?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const step = (by: 1 | -1) => {
    const el = input.current
    if (!el) return
    if (by > 0) el.stepUp()
    else el.stepDown()
    // React and the form's own listener hear it like typing.
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return (
    <span className="stepper" data-small={small || undefined}>
      <button type="button" aria-label={less} onClick={() => step(-1)}>
        <Icon name="minus" />
      </button>
      <input
        ref={input}
        id={id}
        name={id}
        type="number"
        inputMode="numeric"
        required
        min={min}
        max={max}
        step={1}
        defaultValue={defaultValue}
        aria-describedby={describedBy}
        className="numerals"
      />
      <button type="button" aria-label={more} onClick={() => step(1)}>
        <Icon name="plus" />
      </button>
    </span>
  )
}
