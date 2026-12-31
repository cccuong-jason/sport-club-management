'use server'

import { getTranslations } from 'next-intl/server'
import type { Point } from '@/lib/distance'
import { districtNumber } from '@/lib/format'
import type { MapBox } from '@/lib/map-box'
import { requireSession } from '@/lib/server/session'
import { searchArea } from '@/lib/server/venues-near'

/** A venue of the directory to play at. */
export type VenueOption = { slug: string; name: string; district: string | null; at: Point }

/** Venues for a new game in the box of the player's grid cell, which offer the sport. */
export async function venuesToPlayAction(
  box: MapBox,
  q: string,
  sport: string,
): Promise<VenueOption[]> {
  await requireSession()
  const [items, t, tName] = await Promise.all([
    searchArea(box, { q, sport }),
    getTranslations('Match'),
    getTranslations('VenueName.generated'),
  ])
  return items.map((v) => {
    const number = v.district && districtNumber(v.district)
    return {
      slug: v.slug,
      name: v.name || (v.nameLabel ? tName(v.nameLabel.key, v.nameLabel.params) : v.slug),
      district: number ? t('district', { number }) : v.district,
      at: v.location,
    }
  })
}
