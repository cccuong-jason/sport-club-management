'use client'

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { DayField } from '@/components/play/DayField'
import { useActionMessage, useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'

/** A button that opens its content in a dialog (`.sheet-dialog`); a `SheetForm` in it closes it when done. */
export function SheetButton({
  label,
  title,
  text,
  className = 'btn btn-secondary btn-small',
  children,
}: {
  /** What the button says; an icon may stand before the words. */
  label: ReactNode
  title: string
  /** One sentence under the title: what happens with it. */
  text?: ReactNode
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={className}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && (
        <Sheet title={title} text={text} onClose={() => setOpen(false)}>
          {children}
        </Sheet>
      )}
    </>
  )
}

function Sheet({
  title,
  text,
  onClose,
  children,
}: {
  title: string
  text?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby={id} className="sheet-dialog" onClose={onClose}>
      <h2 id={id} className="panel-title">
        {title}
      </h2>
      {text && <p className="panel-say">{text}</p>}
      {children}
    </dialog>
  )
}

/**
 * A form in a sheet: its fields, then its main button and the way out. A refusal is said in the
 * form, because a toast would lie under the dialog, and what was typed stays.
 */
export function SheetForm({
  action,
  submit,
  children,
}: {
  action: (data: FormData) => Promise<ActionResult>
  submit: string
  children: ReactNode
}) {
  const t = useTranslations('Common')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const toast = useActionToast()
  const message = useActionMessage()
  const close = (form: HTMLFormElement | null) => form?.closest('dialog')?.close()
  return (
    <form
      className="sheet-form"
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        // A day that cannot be read is said at its field; without it the form would go off undated.
        const wrong = form.querySelector<HTMLElement>('[aria-invalid="true"]')
        if (wrong) return wrong.focus()
        const data = new FormData(form)
        setError(null)
        start(async () => {
          const r = await action(data)
          if (!r.success) return setError(message(r))
          toast(r)
          close(form)
        })
      }}
    >
      {children}
      {error && (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      )}
      <div className="sheet-actions">
        <button type="submit" disabled={pending} className="btn btn-primary">
          {submit}
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={(e) => close(e.currentTarget.form)}
        >
          {t('cancel')}
        </button>
      </div>
    </form>
  )
}

/** The filled block of every form (`components/play/Field`) around a field of a sheet. `half` puts two side by side. */
export function Field({
  label,
  half,
  children,
}: {
  label: ReactNode
  half?: boolean
  children: ReactNode
}) {
  return (
    <label className="field-block" data-half={half || undefined}>
      <span>{label}</span>
      <span className="field-value">{children}</span>
    </label>
  )
}

/** A day of a form, typed as dd/mm/yyyy in every browser; the form gets "2027-01-02", or nothing. */
export function DateInput({
  name,
  label,
  half,
  required,
}: {
  name: string
  label: string
  half?: boolean
  required?: boolean
}) {
  const [day, setDay] = useState<string | null>(null)
  return (
    <div data-half={half || undefined}>
      <DayField
        required={required}
        label={label}
        value={day}
        onChange={setDay}
        onClear={() => setDay(null)}
      />
      <input type="hidden" name={name} value={day ?? ''} />
    </div>
  )
}
