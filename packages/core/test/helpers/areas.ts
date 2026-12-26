import type { ProvinceId } from '@scm/contract'
import type { MapAreaInput } from '../../src/areas'

/** A square area with its south-west corner at (lat, lng). */
export function squareArea(
  code: string,
  o: {
    provinceId?: ProvinceId
    name?: string
    at: [lat: number, lng: number]
    side?: number
    /** Without its north-east quarter: its box is larger than its outline. */
    notched?: boolean
    neighbours?: string[]
  },
): MapAreaInput {
  const [s, w] = o.at
  const side = o.side ?? 0.1
  const [n, e] = [s + side, w + side]
  const [ms, mw] = [s + side / 2, w + side / 2]
  const ring: [number, number][] = o.notched
    ? [
        [w, s],
        [e, s],
        [e, ms],
        [mw, ms],
        [mw, n],
        [w, n],
        [w, s],
      ]
    : [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ]
  const province = code.length === 2
  return {
    code,
    kind: province ? 'province' : 'ward',
    provinceId: o.provinceId ?? 'ho-chi-minh-city',
    name: province ? '' : (o.name ?? `Ward ${code}`),
    shape: {
      polygons: [[ring]],
      around: [
        [
          [w, n],
          [w, n + 0.1],
        ],
      ],
      neighbours: o.neighbours ?? [],
      frame: { minLat: s, minLng: w, maxLat: n, maxLng: e },
      mark: { path: 'M0 0L100 0L100 100Z', width: 100, height: 100 },
    },
  }
}
