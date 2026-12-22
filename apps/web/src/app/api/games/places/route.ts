import { NextResponse, type NextRequest } from 'next/server'
import { MapPlaceQuery } from '@scm/contract'
import { DiscoveryError, searchMapPlaces } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { problem } from '@/lib/server/push-routes'
import { getSession } from '@/lib/server/session'

/**
 * The Games map's search field (ADR 0055): wards and venues by name near the map centre.
 * The centre is the map's, which the client rounds; nothing here is stored or logged.
 */
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return problem(401, 'unauthenticated')
  const sp = req.nextUrl.searchParams
  const parsed = MapPlaceQuery.safeParse({
    q: sp.get('q') ?? '',
    lat: sp.get('lat') ?? undefined,
    lng: sp.get('lng') ?? undefined,
    limit: 8,
  })
  if (!parsed.success) return problem(400, 'validation_failed')
  try {
    const list = await searchMapPlaces(await getDb(), parsed.data)
    return NextResponse.json(list, { headers: { 'cache-control': 'private, max-age=60' } })
  } catch (e) {
    if (e instanceof DiscoveryError) return problem(400, e.problemCode)
    throw e
  }
}
