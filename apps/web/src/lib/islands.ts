import type { MapBox } from './map-box'

/*
 * Hoang Sa and Truong Sa on every map we draw (ADR 0097). They are Vietnam's, as units of Da Nang and Khanh Hoa,
 * and the world's map data names them otherwise. So no label of a base map shows there and no line of it is
 * drawn there; our own names stand instead. Kept in code, in both languages, because no map may come
 * without them. Code holds no Vietnamese letters (ADR 0013): they are written as escapes.
 */

type Named = { vi: string; en: string }
export type Archipelago = { id: string; name: Named; at: [lng: number, lat: number]; box: MapBox }

/**
 * `box` is where the base map stays silent: wider than the crawler's box of the same islands (a test holds them
 * together), so that the shoals around have no foreign name either, and clear of the mainland and of
 * every island with a venue.
 */
export const ARCHIPELAGOS: readonly Archipelago[] = [
  {
    id: 'hoang-sa',
    name: {
      vi: 'Qu\u1ea7n \u0111\u1ea3o Ho\u00e0ng Sa\n(Vi\u1ec7t Nam)',
      en: 'Hoang Sa Islands\n(Viet Nam)',
    },
    at: [112, 16.4],
    box: { minLng: 110, minLat: 14, maxLng: 114, maxLat: 17.8 },
  },
  {
    id: 'truong-sa',
    name: {
      vi: 'Qu\u1ea7n \u0111\u1ea3o Tr\u01b0\u1eddng Sa\n(Vi\u1ec7t Nam)',
      en: 'Truong Sa Islands\n(Viet Nam)',
    },
    at: [113.7, 9.6],
    box: { minLng: 109.5, minLat: 6.8, maxLng: 116.4, maxLat: 12.2 },
  },
]

/** The sea between them. */
export const SEA = {
  name: { vi: 'Bi\u1ec3n \u0110\u00f4ng', en: 'East Sea' },
  at: [113, 13.1] as [lng: number, lat: number],
  /** No name of the base map for the water in here: the sea has ours, its ridges have none. */
  box: { minLng: 109.5, minLat: 6.8, maxLng: 116.4, maxLat: 19.5 } satisfies MapBox,
}

/** Any language but English reads the Vietnamese names. */
export const nameIn = (name: Named, locale: string) => (locale === 'en' ? name.en : name.vi)

/** A box as a closed ring, for GeoJSON. */
export const ringOf = (b: MapBox): [number, number][] => [
  [b.minLng, b.minLat],
  [b.maxLng, b.minLat],
  [b.maxLng, b.maxLat],
  [b.minLng, b.maxLat],
  [b.minLng, b.minLat],
]
