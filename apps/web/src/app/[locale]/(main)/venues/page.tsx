import { DISCOVERY_LIMITS, VenueSearchQuery } from '@scm/contract'
import { searchVenues } from '@scm/core'
import { MapPin, ShieldCheck, TriangleAlert } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LocateButton } from '@/components/venues/LocateButton'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Venues')
  return { title: t('title') }
}

const coord = (v: string | undefined, max: number) => {
  const n = Number(v)
  return v !== undefined && Number.isFinite(n) && Math.abs(n) <= max ? n : null
}

/** Venues near the player (ADR 0027 search), with each venue's trust status. */
export default async function VenuesPage({
  searchParams,
}: {
  searchParams: Promise<{ lat?: string; lng?: string; q?: string }>
}) {
  await requireSession()
  const sp = await searchParams
  const lat = coord(sp.lat, 90)
  const lng = coord(sp.lng, 180)
  const q = (sp.q ?? '').trim().slice(0, DISCOVERY_LIMITS.queryMaxLength)
  const [t, tName, locale] = await Promise.all([
    getTranslations('Venues'),
    getTranslations('VenueName.generated'),
    getLocale(),
  ])
  const radiusKm = DISCOVERY_LIMITS.venueDefaultRadiusM / 1000
  const result =
    lat !== null && lng !== null
      ? await searchVenues(
          await getDb(),
          VenueSearchQuery.parse({ lat, lng, q: q || undefined, sort: 'distance', limit: 50 }),
        )
      : null

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="venue-q">{t('query')}</Label>
          <Input
            id="venue-q"
            name="q"
            defaultValue={q}
            placeholder={t('queryPlaceholder')}
            className="h-10 w-72 max-w-full"
          />
        </div>
        {lat !== null && lng !== null && (
          <>
            <input type="hidden" name="lat" value={lat} />
            <input type="hidden" name="lng" value={lng} />
            <button
              type="submit"
              className="inline-flex h-10 items-center rounded-md border px-4 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('search')}
            </button>
          </>
        )}
        <LocateButton query={q} />
      </form>

      {result === null ? (
        <EmptyState
          icon={<MapPin className="size-5" aria-hidden />}
          title={t('needLocationTitle')}
          body={t('needLocationBody')}
        />
      ) : (
        <Section
          id="venues"
          title={t('results')}
          aside={t('count', { count: result.items.length, km: radiusKm })}
        >
          {result.items.length === 0 ? (
            <EmptyState title={t('empty')} body={q ? t('emptyBody') : undefined} />
          ) : (
            <ul className="divide-y border-y">
              {result.items.map((v) => {
                const name =
                  v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug)
                const trusted = v.status === 'verified' || v.status === 'owner_claimed'
                return (
                  <li
                    key={v.slug}
                    className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,2fr)_auto] sm:items-center"
                  >
                    <p className="min-w-0 font-semibold">{name}</p>
                    <p
                      className={cn(
                        'flex items-center gap-1.5 text-xs font-semibold',
                        trusted
                          ? 'text-success'
                          : v.status === 'possibly_closed'
                            ? 'text-foreground'
                            : 'text-muted-foreground',
                      )}
                    >
                      {trusted && <ShieldCheck className="size-3.5" aria-hidden />}
                      {v.status === 'possibly_closed' && (
                        <TriangleAlert className="size-3.5 text-warning" aria-hidden />
                      )}
                      {t(`status.${v.status}`)}
                      {v.lastVerifiedAt && (
                        <span className="font-normal text-muted-foreground">
                          {' · '}
                          {t('lastVerified', { date: formatDate(v.lastVerifiedAt, locale) })}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[
                        ...v.pitchTypes.map((p) => t(`pitch.${p}`)),
                        v.priceFrom
                          ? `${t('priceFrom', { amount: formatVnd(v.priceFrom.amountVnd) })} ${t(v.priceFrom.unit === 'hour' ? 'perHour' : 'perMatch')}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="font-heading text-xl leading-none tabular-nums sm:text-right">
                      {t('distance', { km: (v.distanceM / 1000).toFixed(1) })}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>
      )}
    </div>
  )
}
