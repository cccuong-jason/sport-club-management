'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef } from 'react'

/** The one question before a card is public: what others will see, and what they will not. */
export function GoPublic({
  known,
  data,
  onYes,
  onClose,
}: {
  known: boolean
  data: 'level' | 'foot' | 'both' | null
  onYes: () => void
  onClose: () => void
}) {
  const t = useTranslations('Card.sees')
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      aria-describedby={`${id}-what`}
      className="sheet-dialog"
      onClose={onClose}
    >
      <h2 id={id} className="panel-title">
        {t('ask')}
      </h2>
      <div id={`${id}-what`}>
        <p className="panel-say">{t('others')}</p>
        <ul className="points">
          <li>{t('who')}</li>
          <li>{t('strengths')}</li>
          <li>{t('matches')}</li>
          {data && <li>{t('data', { what: data })}</li>}
        </ul>
        <p className="panel-say mt-4">{t('never')}</p>
        <p className="panel-say">{t(known ? 'backKnown' : 'back')}</p>
      </div>
      <div className="card-buttons" data-pair="">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            onYes()
            dialog.current?.close()
          }}
        >
          {t('yes')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => dialog.current?.close()}>
          {t('no')}
        </button>
      </div>
    </dialog>
  )
}
