'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { venuesInAreaAction, type VenueRow } from '@/app/[locale]/(main)/venues/actions'
import { Icon } from '@/components/icons/Icon'
import { EmptyState } from '@/components/layout/EmptyState'
import { Panel } from '@/components/layout/parts'
import { LocationLine } from '@/components/location/LocationLine'
import { Field } from '@/components/play/Field'
import { Status } from '@/components/play/Status'
import { formatKm, type Point } from '@/lib/distance'
import { intlLocale } from '@/lib/format'
import { areaBox, nearest, VENUES_NEAR } from '@/lib/venues-near'
import { askPosition, useOrigin } from '@/lib/viewer-position'
import '@/styles/venues.css'

/**
 * Venues near the player, or near the area they picked (ADR 0062). The position stays here: the
 * server is asked for the box of a grid cell, in a request body, and the distances are measured on
 * the device. Only the name searched for goes in the address.
 */
export function VenueFinder({
  q: initial,
  locating,
}: {
  q: string
  /** A drawn scene while there is no place to look around, rendered on the server. */
  locating: ReactNode
}) {
  const t = useTranslations('Venues')
  const tEmpty = useTranslations('States.empty')
  const intl = intlLocale(useLocale())
  const from = useOrigin()
  const field = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState(initial)
  const [asking, setAsking] = useState(false)
  const [denied, setDenied] = useState(false)
  const [found, setFound] = useState<{ from: Point; q: string; venues: VenueRow[] } | null>(null)
  const [loading, startLoading] = useTransition()

  useEffect(() => {
    if (!from) return
    let current = true
    // In a transition, a failed request reaches the page's error screen.
    startLoading(async () => {
      const venues = await venuesInAreaAction(areaBox(from.at), q)
      if (current) startLoading(() => setFound({ from: from.at, q, venues }))
    })
    return () => {
      current = false
    }
  }, [from, q])

  const search = () => {
    const name = field.current?.value.trim() ?? ''
    setQ(name)
    history.replaceState(
      null,
      '',
      location.pathname + (name ? `?${new URLSearchParams({ q: name })}` : ''),
    )
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    search()
  }
  /** Every venue around, whatever its name. */
  const all = () => {
    if (field.current) field.current.value = ''
    search()
    field.current?.focus()
  }
  const locate = async () => {
    search()
    setAsking(true)
    setDenied(typeof (await askPosition()) === 'string')
    setAsking(false)
  }

  const venues = found && nearest(found.from, found.venues)
  // A search by name alone does not look for the player again.
  const busy = asking || (loading && !found)
  // One action at a time: the location first, then the search it makes possible.
  return (
    <div className="panels venue-page">
      <Panel>
        <form method="get" onSubmit={submit} className="venue-form">
          <Field
            ref={field}
            label={t('query')}
            name="q"
            defaultValue={initial}
            placeholder={t('queryPlaceholder')}
          />
          {from ? (
            <button type="submit" className="btn btn-primary">
              {t('search')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void locate()}
              disabled={busy}
              className="btn btn-primary"
            >
              <Icon name="nearMe" className="size-5" />
              {asking ? t('locating') : t('useLocation')}
            </button>
          )}
          {denied && (
            <p role="alert" className="text-danger">
              {t('locationDenied')}
            </p>
          )}
        </form>
        {from?.area && <LocationLine />}
      </Panel>

      {venues?.length === 0 ? (
        <EmptyState size="small" heading="p" state="search" title={tEmpty('venues')}>
          {found?.q && (
            <button type="button" className="state-btn" onClick={all}>
              {tEmpty('allVenues')}
            </button>
          )}
        </EmptyState>
      ) : venues ? (
        <Panel
          id="venues"
          title={t('results')}
          aside={
            <span className="panel-note">
              {t('count', { count: venues.length, km: VENUES_NEAR.radiusKm })}
            </span>
          }
        >
          <ul className="venue-rows">
            {venues.map((v) => (
              <li key={v.slug} data-venue>
                <span>
                  <b>{v.name}</b>
                  {v.facts && <small>{v.facts}</small>}
                  <Status tone={v.tone}>{v.known}</Status>
                </span>
                <span className="info-value">{formatKm(v.km, intl)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Panel>
          <div className="venue-none">
            {locating}
            {from ? (
              <p role="status" className="panel-title">
                {t('loading')}
              </p>
            ) : (
              <>
                <p className="panel-title">{t('needLocationTitle')}</p>
                <p className="panel-note">{t('needLocationBody')}</p>
              </>
            )}
          </div>
        </Panel>
      )}
    </div>
  )
}
