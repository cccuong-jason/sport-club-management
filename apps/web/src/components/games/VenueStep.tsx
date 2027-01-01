'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { venuesToPlayAction, type VenueOption } from '@/app/[locale]/(main)/games/new/actions'
import { Icon } from '@/components/icons/Icon'
import { LocationLine } from '@/components/location/LocationLine'
import { Distance } from '@/components/match/Distance'
import { Field } from '@/components/play/Field'
import type { Point } from '@/lib/distance'
import { areaBox, nearest } from '@/lib/venues-near'
import { useOrigin } from '@/lib/viewer-position'
import type { GameDraft } from './game-draft'
import { VenueMap } from './VenueMap'

/** As many as fit above the dock with a keyboard open. */
const SHOWN = 4
const TYPING_MS = 300

/**
 * Where the game is: venues of the directory near the player, or near the area they came with, and any name
 * typed by hand. The server is asked for a grid cell's box; distances are measured here (ADR 0062).
 */
export function VenueStep({
  brand,
  draft,
  area,
  error,
  onChange,
}: {
  brand: string
  draft: GameDraft
  /** Where to look when the device does not say where it is. */
  area: Point | null
  error?: string
  onChange: (next: Partial<GameDraft>) => void
}) {
  const t = useTranslations('GameForm')
  const tDetail = useTranslations('GameDetail')
  const origin = useOrigin()
  const from = origin?.at ?? area
  const { venue, listed, sport } = draft
  const [found, setFound] = useState<{ q: string; venues: VenueOption[] } | null>(null)
  const [failed, setFailed] = useState(false)
  // A picked venue leaves the list it was picked from.
  const typed = listed ? null : venue.trim()

  useEffect(() => {
    if (!from || typed === null) return
    let current = true
    const wait = setTimeout(
      () => {
        venuesToPlayAction(areaBox(from), typed, sport).then(
          (venues) => {
            if (!current) return
            setFailed(false)
            setFound({ q: typed, venues })
          },
          () => current && setFailed(true),
        )
      },
      typed ? TYPING_MS : 0,
    )
    return () => {
      current = false
      clearTimeout(wait)
    }
  }, [from, typed, sport])

  const near = from && found ? nearest(from, found.venues).slice(0, SHOWN) : []
  return (
    <>
      <section aria-label={t('venueName')} className="panel venue-step">
        <Field
          label={t('venueSearch')}
          value={venue}
          maxLength={120}
          autoComplete="off"
          error={error}
          onChange={(e) => onChange({ venue: e.target.value, listed: null })}
        />
        {near.length > 0 && (
          <ul aria-label={t('venuesNear')} className="venue-picks">
            {near.map((v) => (
              <li key={v.slug}>
                <button
                  type="button"
                  aria-pressed={listed?.slug === v.slug}
                  className={listed?.slug === v.slug ? 'folded' : undefined}
                  onClick={() =>
                    onChange({
                      venue: v.name.slice(0, 120),
                      listed: { slug: v.slug, district: v.district, at: v.at },
                    })
                  }
                >
                  <Icon name="place" upright />
                  <span>
                    <b>{v.name}</b>
                    <small>
                      {v.district}
                      {origin && <Distance {...v.at} separator={v.district ? ', ' : ''} long />}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div>
          <p role="status" className="field-hint">
            {failed
              ? t('venuesFailed')
              : from && found && near.length === 0 && !listed && t('venuesNone')}
          </p>
          <LocationLine />
        </div>
        {!listed && (
          <Field
            label={t('venueAddress')}
            value={draft.address}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => onChange({ address: e.target.value })}
          />
        )}
      </section>
      {listed?.at && (
        <section aria-labelledby="venue-chosen" className="panel" data-flush>
          <VenueMap
            key={listed.slug}
            {...listed.at}
            sport={sport}
            label={tDetail('mapLabel', { venue })}
          />
          <div className="venue-chosen">
            <h2 id="venue-chosen" className="panel-title">
              {venue}
            </h2>
            <p className="panel-say">{t('bookFirst', { brand })}</p>
          </div>
        </section>
      )}
    </>
  )
}
