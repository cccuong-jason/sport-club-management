import { DISCOVERY_LIMITS, VenueSearchQuery } from '@scm/contract'
import { searchVenues } from '@scm/core'
import { MapPin } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LocateButton } from '@/components/venues/LocateButton'
import { compactUnits } from '@/components/match/CompactVnd'
import { TrustMark, trustKeyOf } from '@/components/match/parts'
import { formatVndCompact } from '@/lib/money'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'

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
  const [t, tName, tTrust, units] = await Promise.all([
    getTranslations('Venues'),
    getTranslations('VenueName.generated'),
    getTranslations('Match.venueTrust'),
    compactUnits(),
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
    <div className="space-y-10">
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
              className="inline-flex h-11 items-center rounded-xl bg-surface px-4 text-sm font-semibold hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
            <ul className="space-y-1 rounded-2xl bg-surface p-2">
              {result.items.map((v) => {
                const name =
                  v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug)
                const trust = trustKeyOf(v.status)
                // One title, one meta line: the trust status, the pitch sizes, the lowest price.
                const meta = [
                  t(`status.${v.status}`),
                  v.pitchTypes.map((p) => t(`pitch.${p}`)).join(', ') || null,
                  v.priceFrom
                    ? `${t('priceFrom', { amount: formatVndCompact(v.priceFrom.amountVnd, units) })} ${t(v.priceFrom.unit === 'hour' ? 'perHour' : 'perMatch')}`
                    : null,
                ].filter(Boolean)
                return (
                  <li key={v.slug} className="flex min-h-14 items-center gap-3 p-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1 font-semibold">
                        <span className="truncate">{name}</span>
                        {trust && (
                          <TrustMark
                            trust={trust}
                            label={tTrust(trust)}
                            onPage
                            className="size-4"
                          />
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                        {meta.join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 font-heading text-lg leading-none tabular-nums">
                      {t('distance', { km: (v.distanceM / 1000).toFixed(1) })}
                    </span>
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
