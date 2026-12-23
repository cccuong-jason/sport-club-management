'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'

export type Confirm = {
  title: string
  lines: string[]
  positions: { id: string; label: string }[]
}

/** What the viewer agrees to before a join: the terms, a position to pick, yes or no. */
export default function ConfirmDialog({
  confirm,
  pending,
  onYes,
  onClose,
}: {
  confirm: Confirm
  pending: boolean
  onYes: (position: string) => void
  onClose: () => void
}) {
  const t = useTranslations('Match')
  const dialog = useRef<HTMLDialogElement>(null)
  const [position, setPosition] = useState(confirm.positions[0]?.id ?? '')
  const titleId = useId()
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby={titleId} className="sheet-dialog" onClose={onClose}>
      <div className="space-y-4 text-left">
        <h2 id={titleId} className="text-lg font-bold leading-snug">
          {confirm.title}
        </h2>
        <ul className="space-y-1 text-sm text-muted-foreground">
          {confirm.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {confirm.positions.length > 0 && (
          <label className="block space-y-1.5 text-sm font-semibold">
            <span>{t('confirm.position')}</span>
            <select
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              className="h-12 w-full rounded-lg border border-input bg-background px-4 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {confirm.positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={pending}
            className="btn btn-primary"
            onClick={() => onYes(position)}
          >
            {t('confirm.yes')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => dialog.current?.close()}
          >
            {t('confirm.no')}
          </button>
        </div>
      </div>
    </dialog>
  )
}
