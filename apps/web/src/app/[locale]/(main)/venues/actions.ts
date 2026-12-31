'use server'

import type { VenueStatus } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { compactUnits } from '@/components/match/CompactVnd'
import type { StatusTone } from '@/components/play/Status'
import type { Point } from '@/lib/distance'
import type { MapBox } from '@/lib/map-box'
import { formatVndCompact } from '@/lib/money'
import { requireSession } from '@/lib/server/session'
import { searchArea } from '@/lib/server/venues-near'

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
  const items = await searchArea(box, { q })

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
