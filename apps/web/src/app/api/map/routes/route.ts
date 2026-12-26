import { NextResponse, type NextRequest } from 'next/server'
import { RouteInput } from '@scm/contract'
import { findRoute, RouteError } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { getRouter, publicCaller } from '@/lib/server/map-api'
import { jsonBody, problem, sameOrigin } from '@/lib/server/push-routes'

/**
 * The way to a pitch (ADR 0067). The position comes in the body, rounded by the browser; it is
 * used for this answer and never stored, logged, cached or put in an error.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return problem(403, 'forbidden')
  const { session, refused } = await publicCaller(req, 'route')
  if (refused) return refused
  const input = RouteInput.safeParse(await jsonBody(req))
  if (!input.success) return problem(400, 'validation_failed')
  try {
    const route = await findRoute(
      await getDb(),
      session && { userId: session.userId },
      input.data,
      getRouter(),
    )
    return NextResponse.json(route, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    if (e instanceof RouteError) return problem(e.code === 'unavailable' ? 503 : 404, e.problemCode)
    throw e
  }
}
