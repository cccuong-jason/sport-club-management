import { MAP_ZOOM, roundCoord, type LatLng } from '@/lib/games-map'
import { askPosition } from '@/lib/viewer-position'
import type { PlacePick } from './MapSearch'

/*
 * The player's position, only when they ask (ADR 0055): rounded here, in the browser, before
 * anything else sees it; the map then centres on a coarser point (about 1 km). Its own chunk,
 * loaded on the first "near me".
 */
export type Located = { me: LatLng; pick: PlacePick } | 'denied' | 'unavailable'

export async function locate(): Promise<Located> {
  // Shared by the page, so the cards' distances follow at once.
  const me = await askPosition()
  if (typeof me === 'string') return me
  return {
    me,
    pick: {
      centre: { lat: roundCoord(me.lat, 2), lng: roundCoord(me.lng, 2) },
      zoom: MAP_ZOOM.area + 1,
    },
  }
}
