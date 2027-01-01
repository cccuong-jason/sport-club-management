import { useId, type ComponentPropsWithRef, type ReactNode } from 'react'

type Own = {
  label: ReactNode
  /** Under the field, while nothing is wrong. */
  hint?: ReactNode
  /** What is wrong and how to put it right, in words. */
  error?: ReactNode
  /** After the value: "VND", "phut" in the reader's language. */
  unit?: ReactNode
}
type Props =
  | (Own & { as?: 'input' } & ComponentPropsWithRef<'input'>)
  | (Own & { as: 'select' } & ComponentPropsWithRef<'select'>)
  | (Own & { as: 'textarea' } & ComponentPropsWithRef<'textarea'>)

/** A filled block with its label in it and the value under that. All of it can be pressed. */
export function Field({ label, hint, error, unit, as, ...rest }: Props) {
  const id = useId()
  const note = error ?? hint
  // One of three elements with their own attributes: the union above has checked them.
  const Tag = (as ?? 'input') as 'input'
  return (
    <div className="field-row">
      <label className="field-block" data-invalid={error ? '' : undefined}>
        <span>{label}</span>
        <span className="field-value">
          <Tag
            {...(rest as ComponentPropsWithRef<'input'>)}
            aria-invalid={error ? true : undefined}
            aria-describedby={note ? id : undefined}
          />
          {unit && <span aria-hidden>{unit}</span>}
        </span>
      </label>
      {note && (
        <p
          id={id}
          role={error ? 'alert' : undefined}
          className={error ? 'field-error' : 'field-hint'}
        >
          {note}
        </p>
      )}
    </div>
  )
}
