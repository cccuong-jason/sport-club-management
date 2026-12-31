import type { CSSProperties, ReactNode } from 'react'

export type ChoiceOption<Id extends string> = {
  id: Id
  label: ReactNode
  /** Tiles only: a ball or a level's picture before the label. */
  picture?: ReactNode
  /** Tiles only: a second line. */
  hint?: ReactNode
}

/**
 * One of a few answers, as native radio buttons (arrow keys come with them). Up to four short ones slide
 * in a track; more, or answers with a picture, are tiles. The chosen one is pale green with the
 * calendar sheet's folded corner. With `onPick` a form holds the answer, else `initial` starts it.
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
  const at = options.findIndex((o) => o.id === (value ?? initial))
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-on={on}
      className={look === 'track' ? 'choice' : 'choice-tiles'}
      style={{ '--n': options.length, '--at': at } as CSSProperties}
    >
      {look === 'track' && onPick && at >= 0 && <i aria-hidden className="choice-thumb folded" />}
      {options.map((o) => (
        <label key={o.id}>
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
    </div>
  )
}
