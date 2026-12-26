'use server'

import { DISCOVERY_LIMITS, VenueSearchQuery, type VenueSearchItem } from '@scm/contract'
import { searchVenues } from '@scm/core'
import { getTranslations } from 'next-intl/server'
import { compactUnits } from '@/components/match/CompactVnd'
import { trustKeyOf, type TrustKey } from '@/components/match/parts'
import type { Point } from '@/lib/distance'
import type { MapBox } from '@/lib/map-box'
import { formatVndCompact } from '@/lib/money'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { isAreaBox, readEnough } from '@/lib/venues-near'

export type VenueRow = {
  slug: string
  at: Point
  name: string
  trust: { key: TrustKey; label: string } | null
  /** One line: the trust status, the pitch sizes, the lowest price. */
  meta: string
}

/**
 * Venues in the box around the player's grid cell (lib/venues-near), by name when `q` is given.
 * The box comes in the request's body, never in an address, and any box finer than a cell's is
 * answered with nothing. The browser measures, orders and cuts the list.
 */
export async function venuesInAreaAction(box: MapBox, q: string): Promise<VenueRow[]> {
  await requireSession()
  const area = {
    minLat: Number(box?.minLat),
    minLng: Number(box?.minLng),
    maxLat: Number(box?.maxLat),
    maxLng: Number(box?.maxLng),
  }
  if (!isAreaBox(area)) return []
  const name = String(q ?? '')
    .trim()
    .slice(0, DISCOVERY_LIMITS.queryMaxLength)
  const db = await getDb()
  const items: VenueSearchItem[] = []
  let cursor: string | undefined
  do {
    const page = await searchVenues(
      db,
      VenueSearchQuery.parse({
        ...area,
        q: name || undefined,
        sort: 'distance',
        limit: DISCOVERY_LIMITS.pageMax,
        cursor,
      }),
    )
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor && !readEnough(items.map((v) => v.distanceM / 1000)))

  const [t, tName, tTrust, units] = await Promise.all([
    getTranslations('Venues'),
    getTranslations('VenueName.generated'),
    getTranslations('Match.venueTrust'),
    compactUnits(),
  ])
  return items.map((v) => {
    const trust = trustKeyOf(v.status)
    return {
      slug: v.slug,
      at: v.location,
      name: v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug),
      trust: trust && { key: trust, label: tTrust(trust) },
      meta: [
        t(`status.${v.status}`),
        v.pitchTypes.map((p) => t(`pitch.${p}`)).join(', '),
        v.priceFrom &&
          `${t('priceFrom', { amount: formatVndCompact(v.priceFrom.amountVnd, units) })} ${t(v.priceFrom.unit === 'hour' ? 'perHour' : 'perMatch')}`,
      ]
        .filter(Boolean)
        .join(' · '),
    }
  })
}
