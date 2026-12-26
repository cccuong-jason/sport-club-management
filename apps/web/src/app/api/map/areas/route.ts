import { NextResponse, type NextRequest } from 'next/server'
import { AreaListQuery } from '@scm/contract'
import { listAreas } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { publicCaller } from '@/lib/server/map-api'
import { problem } from '@/lib/server/push-routes'

/** The provinces, or the units of one, with their small drawings (ADR 0067). */
export async function GET(req: NextRequest) {
  const q = AreaListQuery.safeParse({
    province: req.nextUrl.searchParams.get('province') ?? undefined,
  })
  if (!q.success) return problem(400, 'validation_failed')
  const { refused } = await publicCaller(req, 'areas')
  if (refused) return refused
  return NextResponse.json(await listAreas(await getDb(), q.data), {
    headers: { 'cache-control': 'public, max-age=3600' },
  })
}
