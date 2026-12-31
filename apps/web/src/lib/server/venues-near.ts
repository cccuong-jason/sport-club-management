import 'server-only'
import { DISCOVERY_LIMITS, VenueSearchQuery, venueSport, type VenueSearchItem } from '@scm/contract'
import { searchVenues } from '@scm/core'
import type { MapBox } from '@/lib/map-box'
import { isAreaBox, readEnough } from '@/lib/venues-near'
import { getDb } from './db'

/**
 * The venues in a grid cell's box (lib/venues-near), nearest to its centre first, by name and sport when
 * given. Any box finer than a cell's is answered with nothing.
 */
export async function searchArea(
  box: MapBox,
  { q, sport }: { q: string; sport?: string },
): Promise<VenueSearchItem[]> {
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
  const played = venueSport.safeParse(sport)
  const db = await getDb()
  const items: VenueSearchItem[] = []
  let cursor: string | undefined
  do {
    const page = await searchVenues(
      db,
      VenueSearchQuery.parse({
        ...area,
        q: name || undefined,
        sport: played.success ? played.data : undefined,
        sort: 'distance',
        limit: DISCOVERY_LIMITS.pageMax,
        cursor,
      }),
    )
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor && !readEnough(items.map((v) => v.distanceM / 1000)))
  return items
}
