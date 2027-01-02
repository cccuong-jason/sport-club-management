import 'server-only'
import { unstable_cache } from 'next/cache'
import { PROVINCE_CODES, type AreaSummary, type GamePublic } from '@scm/contract'
import { areasByCode, listAreas, unitsAt } from '@scm/core'
import type { AreaView, Placed, ProvinceView } from '@/components/landing/view'
import { isAreaCode, type CityId } from '@/lib/finder'
import { middleOfFrame } from '@/lib/area-outline'
import { getDb } from './db'
import { areaNames } from './map-area'

/*
 * The areas of the landing's search (ADR 0095): the app's own provinces and wards by GSO code (ADR 0067), and which
 * of them a game stands in. When they cannot be read, the page opens with what it has.
 */

const HOUR = { revalidate: 3600 }

/** The city the older links know a province by. */
export const cityOfProvince = (id: string): CityId =>
  id === 'ho-chi-minh-city' || id === 'ha-noi' ? id : 'elsewhere'

const provinceAreas = unstable_cache(
  async () => (await listAreas(await getDb())).items.map(({ mark: _, ...a }) => a),
  ['landing-provinces'],
  HOUR,
)
const areasOfCodes = unstable_cache(
  async (codes: string[]) => [...(await areasByCode(await getDb(), codes)).values()],
  ['landing-areas'],
  HOUR,
)
const unitsOfPoints = unstable_cache(
  async (points: { lat: number; lng: number }[]) => unitsAt(await getDb(), points),
  ['landing-units'],
  HOUR,
)

type Named = Pick<AreaSummary, 'code' | 'kind' | 'name' | 'provinceId' | 'frame'>

const viewOf = (a: Named, label: string): AreaView => ({
  id: a.code,
  city: cityOfProvince(a.provinceId),
  ...middleOfFrame(a.frame),
  label,
  province: a.provinceId,
})

/** All 34 provinces, by name. */
export async function provinceViews(locale: string): Promise<ProvinceView[]> {
  const names = await areaNames()
  const known = await provinceAreas().catch((err: unknown) => {
    console.error('[landing] provinces', err)
    return []
  })
  const byCode = new Map(known.map((a) => [a.code, a]))
  const by = new Intl.Collator(locale)
  return Object.entries(PROVINCE_CODES)
    .map(([id, code]) => {
      const provinceId = id as AreaSummary['provinceId']
      const a = byCode.get(code) ?? { code, kind: 'province', name: '', provinceId, frame: null }
      return { ...viewOf(a, names.province(provinceId)), province: id }
    })
    .sort((a, b) => by.compare(a.label, b.label))
}

/** The area of a code in an address; null for anything else, also a code nobody has. */
export async function areaViewOf(code: string | null): Promise<AreaView | null> {
  if (!isAreaCode(code)) return null
  try {
    const [[a], names] = await Promise.all([areasOfCodes([code]), areaNames()])
    return a ? viewOf(a, names.label(a)) : null
  } catch (err) {
    console.error('[landing] area', err)
    return null
  }
}

/** The ward of each game that has a position, by the game's id. */
export async function placeGames(games: readonly GamePublic[]): Promise<Map<string, Placed>> {
  const placed = games.flatMap((g) =>
    g.venue.location ? [{ id: g.id, at: g.venue.location }] : [],
  )
  if (placed.length === 0) return new Map()
  try {
    const codes = await unitsOfPoints(placed.map(({ at }) => ({ lat: at.lat, lng: at.lng })))
    const [areas, names] = await Promise.all([
      areasOfCodes([...new Set(codes.flatMap((c) => c ?? []))].sort()),
      areaNames(),
    ])
    const byCode = new Map(areas.map((a) => [a.code, a]))
    return new Map(
      placed.flatMap(({ id }, i) => {
        const a = byCode.get(codes[i] ?? '')
        return a
          ? [[id, { ward: a.code, province: PROVINCE_CODES[a.provinceId], place: names.label(a) }]]
          : []
      }),
    )
  } catch (err) {
    console.error('[landing] wards of games', err)
    return new Map()
  }
}
