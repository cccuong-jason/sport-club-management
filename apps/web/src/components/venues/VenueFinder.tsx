'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { venuesInAreaAction, type VenueRow } from '@/app/[locale]/(main)/venues/actions'
import { Icon } from '@/components/icons/Icon'
import { EmptyState, Section } from '@/components/layout/page'
import { LocationLine } from '@/components/location/LocationLine'
import { TrustMark } from '@/components/match/parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Point } from '@/lib/distance'
import { areaBox, nearest, VENUES_NEAR } from '@/lib/venues-near'
import { askPosition, useOrigin } from '@/lib/viewer-position'

/**
 * Venues near the player, or near the area they picked (ADR 0062). The position stays here: the
 * server is asked for the box of a grid cell, in a request body, and the distances are measured on
 * the device. Only the name searched for goes in the address.
 */
export function VenueFinder({
  q: initial,
  locating,
  nothing,
}: {
  q: string
  /** Drawn scenes for the two empty states, rendered on the server. */
  locating: ReactNode
  nothing: ReactNode
}) {
  const t = useTranslations('Venues')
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
  const locate = async () => {
    search()
    setAsking(true)
    setDenied(typeof (await askPosition()) === 'string')
    setAsking(false)
  }

  const venues = found && nearest(found.from, found.venues)
  // A search by name alone does not look for the player again.
  const busy = asking || (loading && !found)
  return (
    <>
      <form method="get" onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="venue-q">{t('query')}</Label>
          <Input
            ref={field}
            id="venue-q"
            name="q"
            defaultValue={initial}
            placeholder={t('queryPlaceholder')}
            className="h-11 w-72 max-w-full"
          />
        </div>
        {from && (
          <button type="submit" className="btn btn-secondary">
            {t('search')}
          </button>
        )}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => void locate()}
            disabled={busy}
            className="btn btn-primary"
          >
            <Icon name="nearMe" className="size-4" />
            {busy ? t('locating') : t('useLocation')}
          </button>
          {denied && (
            <p role="alert" className="text-sm text-danger">
              {t('locationDenied')}
            </p>
          )}
        </div>
      </form>
      {from?.area && <LocationLine />}

      {!venues ? (
        <EmptyState
          picture={locating}
          title={t('needLocationTitle')}
          body={t('needLocationBody')}
        />
      ) : (
        <Section
          id="venues"
          title={t('results')}
          aside={t('count', { count: venues.length, km: VENUES_NEAR.radiusKm })}
        >
          {venues.length === 0 ? (
            <EmptyState
              picture={nothing}
              title={t('empty')}
              body={found?.q ? t('emptyBody') : undefined}
            />
          ) : (
            <ul className="space-y-1">
              {venues.map((v) => (
                <li
                  key={v.slug}
                  data-venue
                  className="flex min-h-14 items-center gap-3 bg-surface px-3 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1 font-semibold">
                      <span className="truncate">{v.name}</span>
                      {v.trust && (
                        <TrustMark trust={v.trust.key} label={v.trust.label} className="size-4" />
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                      {v.meta}
                    </span>
                  </span>
                  <span className="shrink-0 numerals text-lg">
                    {t('distance', { km: v.km.toFixed(1) })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  )
}
