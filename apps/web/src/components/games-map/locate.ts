import { MAP_ZOOM, roundCoord, roundPosition, type LatLng } from '@/lib/games-map'
import type { PlacePick } from './MapSearch'

/*
 * The player's position, only when they ask (ADR 0055): rounded here, in the browser, before
 * anything else sees it; the map then centres on a coarser point (about 1 km). Its own chunk,
 * loaded on the first "near me".
 */
export type Located = { me: LatLng; pick: PlacePick } | 'denied' | 'unavailable'

export function locate(): Promise<Located> {
  if (!('geolocation' in navigator)) return Promise.resolve('unavailable')
  return new Promise((done) =>
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const me = roundPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        done({
          me,
          pick: {
            centre: { lat: roundCoord(me.lat, 2), lng: roundCoord(me.lng, 2) },
            zoom: MAP_ZOOM.area + 1,
          },
        })
      },
      (err) => done(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    ),
  )
}
