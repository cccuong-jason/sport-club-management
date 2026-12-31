'use client'

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { useActionMessage, useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'

/** A button that opens its content in a dialog (`.sheet-dialog`); a `SheetForm` in it closes it when done. */
export function SheetButton({
  label,
  title,
  className = 'btn btn-secondary btn-small',
  children,
}: {
  /** What the button says; an icon may stand before the words. */
  label: ReactNode
  title: string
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
        <Sheet title={title} onClose={() => setOpen(false)}>
          {children}
        </Sheet>
      )}
    </>
  )
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string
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
      <h2 id={id} className="panel-title mb-4">
        {title}
      </h2>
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

/** A field with its name over it. `half` puts two side by side. */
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
    <label className="sheet-field" data-half={half || undefined}>
      <span>{label}</span>
      {children}
    </label>
  )
}
