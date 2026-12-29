import 'server-only'
import { cache } from 'react'
import { getTranslations } from 'next-intl/server'
import { AreaCode, PROVINCE_CODES, type AreaOutline } from '@scm/contract'
import { areasByCode, DomainError, getAreaOutline, unitsAt } from '@scm/core'
import { MAP_CITIES, roundCoord, type LatLng } from '@/lib/games-map'
import { getDb } from './db'
import { loadPlaces, type GamesMapFilters } from './games-map'
import type { Session } from './session'

/*
 * The area chosen on the Games map (ADR 0067), by its GSO code in the URL: `area=26881`. The landing's
 * older areas use the same parameter with a name (`area=quan-1`), which is no code and only says
 * where the map opens.
 */

export type MapArea = Omit<AreaOutline, 'polygons' | 'around'> & {
  /** "Phu Nhuan" (its accents aside), or a city or province by its short name. */
  title: string
  /** The same with its kind, for a field and in a sentence. */
  label: string
  /** The province, by its short name. */
  province: string
  /** Where the way starts from when no position is shared; null without an outline. */
  centre: LatLng | null
}

/** A province's code, for a link to all of it. */
export const provinceCode = (id: AreaOutline['provinceId']) => PROVINCE_CODES[id]

/** How areas are named in the reader's language. */
export async function areaNames() {
  const [t, tProvinces] = await Promise.all([
    getTranslations('GamesMap.area'),
    getTranslations('SeoPages.provinces'),
  ])
  const province = (id: AreaOutline['provinceId']) =>
    t.has(`short.${id}` as 'short.ho-chi-minh-city')
      ? t(`short.${id}` as 'short.ho-chi-minh-city')
      : tProvinces(id)
  const byCode = new Map(Object.entries(PROVINCE_CODES).map(([id, code]) => [code, id]))
  const title = (a: Pick<AreaOutline, 'code' | 'kind' | 'name'>) =>
    a.kind === 'province' ? province(byCode.get(a.code) as AreaOutline['provinceId']) : a.name
  const label = (a: Pick<AreaOutline, 'code' | 'kind' | 'name'>) =>
    a.kind === 'province' ? title(a) : t(`kind.${a.kind}`, { name: a.name })
  return { province, title, label }
}

/** The middle of the largest part of an outline: islands and far corners do not pull it away. */
export function middleOf(polygons: AreaOutline['polygons']): LatLng | null {
  let best: { size: number; at: LatLng } | null = null
  for (const [ring] of polygons ?? []) {
    let [size, x, y] = [0, 0, 0]
    // From the ring's own corner, so the products stay exact enough.
    const [ox, oy] = ring?.[0] ?? [0, 0]
    for (let i = 1; ring && i < ring.length; i++) {
      const [ax, ay] = [ring[i - 1]![0] - ox, ring[i - 1]![1] - oy]
      const [bx, by] = [ring[i]![0] - ox, ring[i]![1] - oy]
      const cross = ax * by - bx * ay
      size += cross
      x += (ax + bx) * cross
      y += (ay + by) * cross
    }
    if (size !== 0 && (!best || Math.abs(size) > best.size))
      best = {
        size: Math.abs(size),
        at: { lat: roundCoord(oy + y / (3 * size)), lng: roundCoord(ox + x / (3 * size)) },
      }
  }
  return best && best.at
}

/** The area a URL names by code; null for anything else, also a code nobody has. */
export const loadMapArea = cache(async (raw: string | undefined): Promise<MapArea | null> => {
  const code = AreaCode.safeParse(raw)
  if (!code.success) return null
  try {
    const { polygons, around: _, ...area } = await getAreaOutline(await getDb(), code.data)
    const names = await areaNames()
    const city = MAP_CITIES.find((c) => c.id === area.provinceId)
    return {
      ...area,
      title: names.title(area),
      label: names.label(area),
      province: names.province(area.provinceId),
      centre: (area.kind === 'province' && city?.centre) || middleOf(polygons),
    }
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') return null
    throw e
  }
})

/** Where a province's code points while its outline is not loaded: its city, when we know one. */
export const cityOfCode = (raw: string | undefined): LatLng | null =>
  MAP_CITIES.find((c) => PROVINCE_CODES[c.id] === raw)?.centre ?? null

/** What units are called together: all wards, all communes, or both. */
export async function unitKinds(codes: readonly string[]): Promise<'ward' | 'commune' | 'other'> {
  const kinds = new Set([...(await areasByCode(await getDb(), codes)).values()].map((a) => a.kind))
  const [only] = kinds
  return kinds.size === 1 && (only === 'ward' || only === 'commune') ? only : 'other'
}

/** How many games stand in each unit of a province, most first. */
export async function gamesPerUnit(
  session: Session,
  provinceId: AreaOutline['provinceId'],
  filters: GamesMapFilters,
): Promise<{ code: string; count: number }[]> {
  const { places } = await loadPlaces(session, { area: provinceCode(provinceId) }, filters)
  return countPerUnit(places)
}

/** Places with their games, counted by the unit they stand in. */
export async function countPerUnit(
  places: readonly { at: LatLng; sports: readonly { count: number }[] }[],
): Promise<{ code: string; count: number }[]> {
  const units = await unitsAt(
    await getDb(),
    places.map((p) => p.at),
  )
  const sum = new Map<string, number>()
  units.forEach((code, i) => {
    if (code)
      sum.set(code, places[i]!.sports.reduce((n, s) => n + s.count, 0) + (sum.get(code) ?? 0))
  })
  return [...sum]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
}
