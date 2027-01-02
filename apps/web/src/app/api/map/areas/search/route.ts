import { NextResponse, type NextRequest } from 'next/server'
import { PROVINCE_CODES } from '@scm/contract'
import { listUnitNames } from '@scm/core'
import { findAreas, indexAreas } from '@/lib/area-search'
import vi from '@/messages/vi.json'
import en from '@/messages/en.json'
import { getDb } from '@/lib/server/db'
import former from '@/lib/server/former-names.json'
import { publicCaller } from '@/lib/server/map-api'
import { problem } from '@/lib/server/push-routes'

/*
 * Provinces, wards and communes by name, also by the names of before July 2025 (ADR 0095). The page says
 * which areas have games on it and which province is open; the answer depends on nothing else, and what was typed is not kept.
 */

const HOUR = 3_600_000
const FOUND = 24
let index: { at: number; list: ReturnType<typeof indexAreas> } | null = null

async function build() {
  const units = await listUnitNames(await getDb())
  const was = former as { provinces: Record<string, string[]>; units: Record<string, string[]> }
  const names = (id: string) => [
    vi.SeoPages.provinces[id as 'hue'],
    en.SeoPages.provinces[id as 'hue'],
    (vi.GamesMap.area.short as Record<string, string>)[id] ?? '',
    (vi.Landing.cities as Record<string, string>)[id] ?? '',
  ]
  const provinces = Object.entries(PROVINCE_CODES).map(([id, code]) => ({
    area: { code, kind: 'province' as const, name: '', provinceId: id as 'hue' },
    names: names(id),
    former: was.provinces[id] ?? [],
  }))
  const kinds: Record<string, string> = vi.GamesMap.area.kind
  return indexAreas([
    ...provinces,
    ...units.map((area) => ({
      area,
      names: [area.name, kinds[area.kind]!.replace('{name}', area.name)],
      former: was.units[area.code] ?? [],
    })),
  ])
}

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim()
  if (!q || q.length > 60) return problem(400, 'validation_failed')
  const province = req.nextUrl.searchParams.get('province')
  const games = req.nextUrl.searchParams.get('games') ?? ''
  if (games.length > 1500 || !/^[\d,]*$/.test(games)) return problem(400, 'validation_failed')
  const { refused } = await publicCaller(req, 'areas')
  if (refused) return refused
  if (!index || Date.now() - index.at > HOUR) index = { at: Date.now(), list: await build() }
  const { list } = index
  // The worker has not loaded the areas yet: asked again next time.
  if (list.length <= Object.keys(PROVINCE_CODES).length) index = null
  return NextResponse.json(
    { items: findAreas(list, q, FOUND, { games: new Set(games.split(',')), province }) },
    { headers: { 'cache-control': 'public, max-age=3600' } },
  )
}
