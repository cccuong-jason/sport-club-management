import { MAP_ZOOM, roundCoord, type LatLng } from '@/lib/games-map'
import { askPosition } from '@/lib/viewer-position'
import type { PlacePick } from './MapSearch'

/*
 * The player's position, only when they ask (ADR 0055): rounded here, in the browser, before
 * anything else sees it; the map then centres on a coarser point (about 1 km). Its own chunk,
 * loaded on the first "near me".
 */
type Answer = { me: LatLng; pick: PlacePick } | 'denied' | 'unavailable'

/** The area around a position: a coarser centre, so the address bar never holds the position. */
export const nearPick = (at: LatLng): PlacePick => ({
  centre: { lat: roundCoord(at.lat, 2), lng: roundCoord(at.lng, 2) },
  zoom: MAP_ZOOM.area + 1,
})

export async function locate(): Promise<Answer> {
  // Shared by the page, so the cards' distances follow at once.
  const me = await askPosition()
  return typeof me === 'string' ? me : { me, pick: nearPick(me) }
}
