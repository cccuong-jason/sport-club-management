import { MAP_ZOOM, pickAt, roundCoord, type LatLng, type PlacePick } from '@/lib/games-map'
import { askPosition, type Refusal } from '@/lib/viewer-position'

/*
 * The player's position, only when they ask (ADR 0055): rounded here, in the browser, before
 * anything else sees it; the map then centres on a coarser point (about 1 km). Its own chunk,
 * loaded on the first "near me".
 */

/** The area around a position: a coarser centre, so the address bar never holds the position. */
export const nearPick = (at: LatLng): PlacePick =>
  pickAt({ lat: roundCoord(at.lat, 2), lng: roundCoord(at.lng, 2) }, MAP_ZOOM.area + 1)

/** Asks, then says where to look, or why there is no position. */
export async function locate(
  found: (me: LatLng, pick: PlacePick) => void,
  refused: (why: Refusal) => void,
) {
  // Shared by the page, so the cards' distances follow at once.
  const me = await askPosition()
  if (typeof me === 'string') refused(me)
  else found(me, nearPick(me))
}
