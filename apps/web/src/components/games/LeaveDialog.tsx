'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'

/** Asked before a game that is half written is left. */
export default function LeaveDialog({
  onLeave,
  onStay,
}: {
  onLeave: () => void
  onStay: () => void
}) {
  const t = useTranslations('GameForm.leave')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="leave-title"
      aria-describedby="leave-say"
      className="sheet-dialog leave-dialog"
      onClose={onStay}
    >
      <h2 id="leave-title" className="panel-title">
        {t('title')}
      </h2>
      <p id="leave-say" className="panel-say">
        {t('say')}
      </p>
      <button type="button" className="btn btn-primary" onClick={() => dialog.current?.close()}>
        {t('stay')}
      </button>
      <button type="button" className="btn btn-secondary" onClick={onLeave}>
        {t('go')}
      </button>
    </dialog>
  )
}
