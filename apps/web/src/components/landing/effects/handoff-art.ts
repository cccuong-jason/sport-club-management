/* The strips of "handoff" (ADR 0084), cut by design/landing/build_handoff.mjs, which prints these numbers. */

const VERSION = 'v1'
/** Poses, width and height of one, where the ground under the person is in it, pixels of a metre. */
type Strip = readonly [poses: number, w: number, h: number, ax: number, ay: number, metre: number]

export const STRIPS = {
  hug: [6, 217, 517, 109.3, 515.5, 312],
  free: [6, 296, 595, 172.2, 594.9, 312],
  football: [7, 320, 518, 123.3, 517.5, 290],
  badminton: [7, 497, 715, 225.1, 750.8, 290],
  basketball: [7, 386, 637, 166, 659.6, 290],
  pickleball: [7, 329, 509, 78.9, 507.6, 290],
  volleyball: [7, 426, 583, 202.1, 641.5, 290],
  tennis: [7, 463, 634, 229.2, 628.4, 290],
  futsal: [7, 306, 495, 86.3, 494.4, 290],
  table_tennis: [7, 353, 515, 106.8, 514.2, 290],
} satisfies Record<string, Strip>
export type StripId = keyof typeof STRIPS

export const stripFile = (id: StripId) => `/landing/play-${id.replace('_', '-')}.${VERSION}.avif`
