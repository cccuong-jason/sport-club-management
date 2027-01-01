import type { MapAreaInput } from '@scm/core'

/*
 * Areas of the e2e map (ADR 0067): squares around places of the seed, with GSO-like codes. Specs read
 * their codes and names from here.
 */

const square = (
  code: string,
  name: string,
  [s, w, n, e]: readonly [number, number, number, number],
  neighbours: string[] = [],
  provinceId: MapAreaInput['provinceId'] = 'ho-chi-minh-city',
): MapAreaInput => ({
  code,
  kind: code.length === 2 ? 'province' : 'ward',
  provinceId,
  name,
  shape: {
    polygons: [
      [
        [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ],
      ],
    ],
    around: [
      [
        [e, s],
        [e + 0.02, s - 0.01],
      ],
    ],
    neighbours,
    frame: { minLat: s, minLng: w, maxLat: n, maxLng: e },
    mark: { path: 'M0 20L70 0L100 60L40 90Z', width: 100, height: 90 },
  },
})

/** Holds the seed's two halls of that name. */
export const PHU_NHUAN = { code: '27058', name: 'Phu Nhuan' }
/** Beside it, without a single game. */
export const QUIET = { code: '27061', name: 'Quiet Fields' }
export const CITY = '79'

export const AREAS: MapAreaInput[] = [
  square(CITY, '', [10.6, 106.4, 11.0, 107.0]),
  square('01', '', [20.9, 105.7, 21.2, 106.0], [], 'ha-noi'),
  square(PHU_NHUAN.code, PHU_NHUAN.name, [10.798, 106.67, 10.808, 106.69], [QUIET.code]),
  square(QUIET.code, QUIET.name, [10.7, 106.6, 10.72, 106.62], [PHU_NHUAN.code]),
  // Known by name only: no outline, no games.
  { ...square('27064', 'Not Drawn', [0, 0, 1, 1]), shape: null },
]

/** Rarely offered, so that the other specs' venues stay out of the answer. */
export const MEET_SPORT = 'table_tennis'
export const MEET_VENUES = ['Halfway Table Tennis', 'North Table Tennis', 'South Table Tennis']
