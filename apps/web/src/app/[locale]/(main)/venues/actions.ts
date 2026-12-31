'use server'

import {
  DISCOVERY_LIMITS,
  VenueSearchQuery,
  type VenueSearchItem,
  type VenueStatus,
} from '@scm/contract'
import { searchVenues } from '@scm/core'
import { getTranslations } from 'next-intl/server'
import { compactUnits } from '@/components/match/CompactVnd'
import type { StatusTone } from '@/components/play/Status'
import type { Point } from '@/lib/distance'
import type { MapBox } from '@/lib/map-box'
import { formatVndCompact } from '@/lib/money'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { isAreaBox, readEnough } from '@/lib/venues-near'

/** How sure we are of a place, as the colour and icon of its words. */
const TONES: Record<VenueStatus, StatusTone> = {
  verified: 'ok',
  owner_claimed: 'ok',
  multi_source: 'ok',
  unverified: 'wait',
  possibly_closed: 'todo',
}

export type VenueRow = {
  slug: string
  at: Point
  name: string
  /** The pitch sizes and the lowest price, in one line; may be empty. */
  facts: string
  /** What we know about the place, as a sentence a player can use. */
  known: string
  tone: StatusTone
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

  const [t, tName, units] = await Promise.all([
    getTranslations('Venues'),
    getTranslations('VenueName.generated'),
    compactUnits(),
  ])
  return items.map((v) => ({
    slug: v.slug,
    at: v.location,
    name: v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug),
    facts: [
      ...v.pitchTypes.map((p) => t(`pitch.${p}`)),
      v.priceFrom &&
        `${t('priceFrom', { amount: formatVndCompact(v.priceFrom.amountVnd, units) })} ${t(v.priceFrom.unit === 'hour' ? 'perHour' : 'perMatch')}`,
    ]
      .filter(Boolean)
      .join(', '),
    known: t(`status.${v.status}`),
    tone: TONES[v.status],
  }))
}
