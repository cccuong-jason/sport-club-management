'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons/Icon'
import { Segmented } from '@/components/layout/parts'
import type { CardView } from './art'
import { SHAPES, sharePicture, type Shape } from './share-picture'

/** The dialog that makes a picture of the card and hands it on. */
export function ShareCard({ card, onClose }: { card: CardView; onClose: () => void }) {
  const t = useTranslations('Card.share')
  const tl = useTranslations('Lead.edit')
  const dialog = useRef<HTMLDialogElement>(null)
  const [shape, setShape] = useState<Shape>('tall')
  const [named, setNamed] = useState(true)
  const [made, setMade] = useState<{ href: string; file: File } | 'failed' | null>(null)

  useEffect(() => {
    const box = dialog.current
    box?.showModal()
    return () => box?.close()
  }, [])
  useEffect(() => {
    let over = false
    let href: string | undefined
    setMade(null)
    sharePicture(card, shape, named)
      .then((blob) => {
        if (over) return
        href = URL.createObjectURL(blob)
        setMade({ href, file: new File([blob], `card-${shape}.png`, { type: 'image/png' }) })
      })
      .catch(() => !over && setMade('failed'))
    return () => {
      over = true
      if (href) URL.revokeObjectURL(href)
    }
  }, [card, shape, named])

  const ready = made && made !== 'failed' ? made : null
  const canSend = ready && navigator.canShare?.({ files: [ready.file] })
  return (
    <dialog ref={dialog} className="card-share" aria-labelledby="share-title" onClose={onClose}>
      <div className="page-bar">
        <h2 id="share-title">{t('title')}</h2>
        <button type="button" className="bar-button" aria-label={t('close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="card-share-view" data-shape={shape} aria-busy={made === null}>
        {ready ? (
          /* eslint-disable-next-line @next/next/no-img-element -- made on this device */
          <img
            src={ready.href}
            alt={t('alt')}
            width={SHAPES[shape].width}
            height={SHAPES[shape].height}
          />
        ) : (
          <p role="status">{t(made === 'failed' ? 'failed' : 'making')}</p>
        )}
      </div>
      <Segmented
        label={t('shape')}
        current={shape}
        onPick={setShape}
        options={(Object.keys(SHAPES) as Shape[]).map((id) => ({
          id,
          label: (
            <>
              <span aria-hidden className="card-shape" data-shape={id} />
              {t(id)}
            </>
          ),
        }))}
      />
      <label className="card-switch">
        <input
          type="checkbox"
          role="switch"
          checked={named}
          onChange={(e) => setNamed(e.target.checked)}
        />
        {t('name')}
      </label>
      <p className="panel-say">{tl('share')}</p>
      <div className="card-buttons">
        {canSend && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void navigator.share({ files: [ready.file] }).catch(() => undefined)}
          >
            {t('send')}
          </button>
        )}
        {ready && (
          <a
            className={`btn ${canSend ? 'btn-secondary' : 'btn-primary'}`}
            href={ready.href}
            download={ready.file.name}
          >
            {t('save')}
          </a>
        )}
      </div>
    </dialog>
  )
}
