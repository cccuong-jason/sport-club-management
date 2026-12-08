/*
 * Geohash (base 32, interleaved longitude/latitude bits) for blocking: venues in the same or an
 * adjacent cell are compared, everything else is not. Pure and isomorphic.
 *
 * Cell size at Vietnam's latitudes (8-23 N): precision 5 is about 4.9 x 4.9 km, precision 6
 * about 1.2 x 0.6 km, precision 7 about 150 x 150 m.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

export function geohashEncode(lat: number, lng: number, precision: number): string {
  let latLo = -90
  let latHi = 90
  let lngLo = -180
  let lngHi = 180
  let out = ''
  let bit = 0
  let ch = 0
  let even = true
  while (out.length < precision) {
    if (even) {
      const mid = (lngLo + lngHi) / 2
      if (lng >= mid) {
        ch = (ch << 1) | 1
        lngLo = mid
      } else {
        ch <<= 1
        lngHi = mid
      }
    } else {
      const mid = (latLo + latHi) / 2
      if (lat >= mid) {
        ch = (ch << 1) | 1
        latLo = mid
      } else {
        ch <<= 1
        latHi = mid
      }
    }
    even = !even
    if (++bit === 5) {
      out += BASE32[ch]
      bit = 0
      ch = 0
    }
  }
  return out
}

/** The cell's bounds: [south, west, north, east]. */
export function geohashBounds(hash: string): [number, number, number, number] {
  let latLo = -90
  let latHi = 90
  let lngLo = -180
  let lngHi = 180
  let even = true
  for (const c of hash) {
    const v = BASE32.indexOf(c)
    if (v < 0) throw new Error(`geohash: invalid character ${JSON.stringify(c)}`)
    for (let b = 4; b >= 0; b--) {
      const on = (v >> b) & 1
      if (even) {
        const mid = (lngLo + lngHi) / 2
        if (on) lngLo = mid
        else lngHi = mid
      } else {
        const mid = (latLo + latHi) / 2
        if (on) latLo = mid
        else latHi = mid
      }
      even = !even
    }
  }
  return [latLo, lngLo, latHi, lngHi]
}

/**
 * The cell and its eight neighbours (fewer at the poles; longitude wraps). Computed from the
 * cell's centre and size, which is exact for cells of one precision.
 */
export function geohashNeighbourhood(hash: string): string[] {
  const [s, w, n, e] = geohashBounds(hash)
  const dLat = n - s
  const dLng = e - w
  const cLat = (s + n) / 2
  const cLng = (w + e) / 2
  const out = new Set<string>()
  for (const dy of [-1, 0, 1]) {
    const lat = cLat + dy * dLat
    if (lat <= -90 || lat >= 90) continue
    for (const dx of [-1, 0, 1]) {
      let lng = cLng + dx * dLng
      if (lng >= 180) lng -= 360
      if (lng < -180) lng += 360
      out.add(geohashEncode(lat, lng, hash.length))
    }
  }
  return [...out]
}
