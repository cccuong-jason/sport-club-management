'use client'

import { LocateFixed, ShieldCheck } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LazyPlayer } from '@/components/brand/LazyPlayer'
import type { AreaGroup } from '@/lib/areas'
import type { Point } from '@/lib/distance'
import {
  askPosition,
  pickArea,
  positionPermission,
  setAsked,
  type Refusal,
} from '@/lib/viewer-position'

/** For a map on the page (`scm:located`): where to look now. `mine`: the player's own position. */
export type Located = { at: Point; mine: boolean }
const located = (detail: Located) =>
  window.dispatchEvent(new CustomEvent('scm:located', { detail }))

/**
 * Asking for the location (ADR 0062), in a native modal dialog: why, and that it stays on this
 * device; the browser's own prompt opens only from the button. Refused or not available, the
 * player picks an area by hand instead. Its own chunk.
 */
export default function LocationSheet({ onClose }: { onClose: () => void }) {
  const t = useTranslations('Location')
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [step, setStep] = useState<'ask' | 'asking' | 'area'>('ask')
  const [refusal, setRefusal] = useState<Refusal | null>(null)

  useEffect(() => {
    // Refused earlier: the browser would not ask again, so its button would do nothing.
    void positionPermission().then((state) => {
      if (state === 'denied' || state === 'none') {
        setRefusal(state === 'denied' ? 'denied' : 'unavailable')
        setStep('area')
      }
      if (dialog.current && !dialog.current.open) dialog.current.showModal()
    })
  }, [])

  const allow = async () => {
    setAsked()
    setStep('asking')
    const r = await askPosition()
    if (typeof r === 'string') {
      setRefusal(r)
      return setStep('area')
    }
    located({ at: r, mine: true })
    dialog.current?.close()
  }

  // On the page itself: a card or list around the button may be hidden while this is open.
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="sheet-dialog location-sheet"
      onClose={() => {
        setAsked()
        onClose()
      }}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      {step === 'area' ? (
        <div className="location-words">
          <h2 id={titleId} className="deck-title">
            {t('area.title')}
          </h2>
          <p role="status">{refusal ? t(`area.${refusal}`) : t('area.why')}</p>
          <AreaPicker
            onPick={(at) => {
              located({ at, mine: false })
              dialog.current?.close()
            }}
            onLater={() => dialog.current?.close()}
          />
        </div>
      ) : (
        <>
          <LazyPlayer sport={null} move="look" className="location-player" />
          <div className="location-words">
            <h2 id={titleId} className="deck-title">
              {t('title')}
            </h2>
            <p>{t('why')}</p>
            <p className="location-private">
              <ShieldCheck aria-hidden />
              {t('private')}
            </p>
            <div className="location-actions">
              <button
                type="button"
                className="btn btn-primary"
                aria-disabled={step === 'asking' || undefined}
                onClick={() => step === 'ask' && void allow()}
              >
                <LocateFixed aria-hidden className="size-[1.125rem]" />
                {t(step === 'asking' ? 'asking' : 'allow')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => dialog.current?.close()}
              >
                {t('later')}
              </button>
            </div>
            <button type="button" className="location-link" onClick={() => setStep('area')}>
              {t('byHand')}
            </button>
          </div>
        </>
      )}
    </dialog>,
    document.body,
  )
}

/** Two native lists: the city, then the ward. The whole list comes at once; the pick stays here. */
function AreaPicker({ onPick, onLater }: { onPick: (at: Point) => void; onLater: () => void }) {
  const t = useTranslations('Location')
  const locale = useLocale()
  const [groups, setGroups] = useState<AreaGroup[] | 'failed' | null>(null)
  const [city, setCity] = useState(0)
  const [area, setArea] = useState(0)
  const first = useRef<HTMLSelectElement>(null)
  const ready = Array.isArray(groups)

  useEffect(() => {
    let here = true
    fetch(`/api/games/areas?locale=${locale}`)
      .then((r) => (r.ok ? (r.json() as Promise<AreaGroup[]>) : Promise.reject(new Error())))
      .then(
        (list) => here && setGroups(list),
        () => here && setGroups('failed'),
      )
    return () => {
      here = false
    }
  }, [locale])
  useEffect(() => {
    if (ready) first.current?.focus()
  }, [ready])

  if (groups === 'failed') return <p role="alert">{t('area.failed')}</p>
  const areas = ready ? (groups[city]?.areas ?? []) : []
  const chosen = areas[area]
  return (
    <form
      className="location-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!chosen) return
        pickArea(chosen)
        onPick({ lat: chosen.lat, lng: chosen.lng })
      }}
    >
      <label>
        <span className="form-label">{t('area.city')}</span>
        <select
          ref={first}
          className="field"
          disabled={!ready}
          value={city}
          onChange={(e) => {
            setCity(Number(e.target.value))
            setArea(0)
          }}
        >
          {ready &&
            groups.map((g, i) => (
              <option key={g.id} value={i}>
                {g.name}
              </option>
            ))}
        </select>
      </label>
      {areas.length > 1 && (
        <label>
          <span className="form-label">{t('area.ward')}</span>
          <select className="field" value={area} onChange={(e) => setArea(Number(e.target.value))}>
            {areas.map((a, i) => (
              <option key={`${a.name}-${i}`} value={i}>
                {a.name === (ready && groups[city]?.name) ? t('area.centre') : a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="location-actions">
        <button type="submit" className="btn btn-primary" disabled={!chosen}>
          {t('area.use')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onLater}>
          {t('later')}
        </button>
      </div>
    </form>
  )
}
