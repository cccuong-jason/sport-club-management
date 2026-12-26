/*
 * Map boxes and the rounding that keeps a player's position coarse (ADR 0055): pure,
 * isomorphic and unit tested (through lib/games-map, which re-exports them). Apart from
 * lib/games-map so the Games page's first load carries only these.
 */

export type LatLng = { lat: number; lng: number }
export type MapBox = { minLat: number; minLng: number; maxLat: number; maxLng: number }

/** Zoom levels: a city, a district, a street. */
export const MAP_ZOOM = { city: 11, area: 13, place: 15, min: 5, max: 18 } as const

/**
 * A player's position goes into a query rounded to 3 decimals (about 110 m north-south), on
 * the client, and is never stored or logged (ADR 0055).
 */
export const roundCoord = (v: number, decimals = 3) => {
  const f = 10 ** decimals
  return Math.round(v * f) / f
}

export const boxCentre = (b: MapBox): LatLng => ({
  lat: (b.minLat + b.maxLat) / 2,
  lng: (b.minLng + b.maxLng) / 2,
})

export const inBox = (b: MapBox, p: LatLng) =>
  p.lat >= b.minLat && p.lat <= b.maxLat && p.lng >= b.minLng && p.lng <= b.maxLng

export const boxContains = (outer: MapBox, inner: MapBox) =>
  inner.minLat >= outer.minLat &&
  inner.maxLat <= outer.maxLat &&
  inner.minLng >= outer.minLng &&
  inner.maxLng <= outer.maxLng

/** A box around a point, `halfDeg` each way (longitude widened for the latitude). */
export function boxAround(p: LatLng, halfDeg: number, aspect = 1): MapBox {
  const lngHalf = (halfDeg * aspect) / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180))
  return clean({
    minLat: p.lat - halfDeg,
    maxLat: p.lat + halfDeg,
    minLng: p.lng - lngHalf,
    maxLng: p.lng + lngHalf,
  })
}

/** A place to look at: where, how close, and the box to search while there is no map to ask. */
export type PlacePick = { centre: LatLng; zoom: number; box: MapBox }
export const pickAt = (centre: LatLng, zoom: number): PlacePick => ({
  centre,
  zoom,
  box: boxAround(centre, 0.04 * 2 ** (MAP_ZOOM.area - zoom)),
})

/**
 * The box to fetch for a viewport: grown by `ratio` on each side so short pans need no new
 * request, then cut to `maxDeg` a side around its centre (the API's limit), rounded to 4
 * decimals so equal views give equal (cacheable) queries.
 */
export function fetchBox(view: MapBox, maxDeg: number, ratio = 0.25): MapBox {
  const dLat = (view.maxLat - view.minLat) * ratio
  const dLng = (view.maxLng - view.minLng) * ratio
  const grown = {
    minLat: view.minLat - dLat,
    maxLat: view.maxLat + dLat,
    minLng: view.minLng - dLng,
    maxLng: view.maxLng + dLng,
  }
  const c = boxCentre(grown)
  const halfLat = Math.min(maxDeg, grown.maxLat - grown.minLat) / 2
  const halfLng = Math.min(maxDeg, grown.maxLng - grown.minLng) / 2
  return clean({
    minLat: c.lat - halfLat,
    maxLat: c.lat + halfLat,
    minLng: c.lng - halfLng,
    maxLng: c.lng + halfLng,
  })
}

/** True when a viewport is wider or taller than the API serves (then: "zoom in"). */
export const tooWide = (view: MapBox, maxDeg: number) =>
  view.maxLat - view.minLat > maxDeg || view.maxLng - view.minLng > maxDeg

function clean(b: MapBox): MapBox {
  const r = (v: number) => Math.round(v * 1e4) / 1e4
  return {
    minLat: Math.max(-90, r(b.minLat)),
    maxLat: Math.min(90, r(b.maxLat)),
    minLng: Math.max(-180, r(b.minLng)),
    maxLng: Math.min(180, r(b.maxLng)),
  }
}
