import type { ReactNode } from 'react'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'

export type ChoiceOption<Id extends string> = {
  id: Id
  label: ReactNode
  /** Tiles only: a ball or a level's picture before the label. */
  picture?: ReactNode
  /** Tiles only: a second line. */
  hint?: ReactNode
}

/**
 * One of a few answers, as native radio buttons (arrow keys come with them). Up to four short ones stand
 * in a bar; more, or answers with a picture, are tiles. The chosen one is the rubber thumb (ADR 0092). With `onPick` a form holds the answer, else `initial` starts it.
 */
export function Choice<Id extends string>({
  name,
  label,
  options,
  value,
  initial,
  onPick,
  form,
  look = options.length > 4 || options.some((o) => o.picture) ? 'tiles' : 'track',
  on,
}: {
  name: string
  /** The question; also its name for a screen reader, so repeat a heading that stands above. */
  label: string
  options: readonly ChoiceOption<Id>[]
  value?: Id | null
  initial?: Id
  onPick?: (id: Id) => void
  /** The id of a form elsewhere on the page that sends the answer. */
  form?: string
  look?: 'track' | 'tiles'
  /** On the ground, where there is no panel behind it, the track is white. */
  on?: 'ground'
}) {
  return (
    <RubberTrack
      role="radiogroup"
      aria-label={label}
      data-on={on}
      touch={look === 'track' ? 'x' : undefined}
      className={look === 'track' ? 'rubber-bar choice' : 'choice-tiles'}
    >
      {options.map((o) => (
        <label key={o.id} className={RUBBER_SLOT}>
          <input
            type="radio"
            name={name}
            form={form}
            value={o.id}
            {...(onPick
              ? { checked: value === o.id, onChange: () => onPick(o.id) }
              : { defaultChecked: initial === o.id })}
          />
          {o.picture}
          <span>
            {o.label}
            {o.hint && <small>{o.hint}</small>}
          </span>
        </label>
      ))}
    </RubberTrack>
  )
}
