import type { AreaOutline } from '@scm/contract'

/*
 * Reads of the areas (ADR 0067) for the map and the picker. The answers are the same for everybody;
 * the version in the link lets the browser keep an outline for good.
 */

const get = <T>(path: string): Promise<T | null> =>
  fetch(path)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null)

/** An area's outline; null when it does not come: the map then stays plain. */
export const outlineOf = (code: string, version: string) =>
  get<AreaOutline>(`/api/map/areas/${code}?v=${encodeURIComponent(version)}`)

export type AreaTile = Pick<AreaOutline, 'code' | 'kind' | 'name' | 'provinceId' | 'mark' | 'frame'>

/** The 34 provinces, or the wards and communes of one. */
export const areasOf = (province?: string) =>
  get<{ items: AreaTile[] }>(`/api/map/areas${province ? `?province=${province}` : ''}`).then(
    (r) => r?.items ?? null,
  )

const round = (n: number) => Math.round(n * 1000) / 1000

/** The middle of an area's frame; the middle of the country while it has none. */
export const middleOfFrame = (frame: AreaTile['frame']) =>
  frame
    ? {
        lat: round((frame.minLat + frame.maxLat) / 2),
        lng: round((frame.minLng + frame.maxLng) / 2),
      }
    : { lat: 16, lng: 106 }

/** What a search for an area answers: the official name, and the former one that matched. */
export type AreaFound = Pick<AreaOutline, 'code' | 'kind' | 'name' | 'provinceId'> & {
  former: string | null
}
/** Areas with games first, then those of the province looked at, then the others. */
export const searchAreas = (q: string, province: string, games: readonly string[]) =>
  get<{ items: AreaFound[] }>(
    `/api/map/areas/search?${new URLSearchParams({ q, province, games: [...games].sort().join() })}`,
  ).then((r) => r?.items ?? null)

/** For matching what somebody types: accents, case and the d with a stroke aside. */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\u0111/gi, 'd')
    .toLowerCase()
    .trim()
