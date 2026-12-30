import { NextResponse, type NextRequest } from 'next/server'
import { MeetingInput } from '@scm/contract'
import { findMeetingPoint, MeetingError } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { getRouter, publicCaller } from '@/lib/server/map-api'
import { jsonBody, problem, sameOrigin } from '@/lib/server/push-routes'

/**
 * A fair meeting point (ADR 0077). The areas come in the body, without names; they are used for this
 * answer and never stored, logged, cached or put in an error.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return problem(403, 'forbidden')
  const { refused } = await publicCaller(req, 'meeting')
  if (refused) return refused
  const input = MeetingInput.safeParse(await jsonBody(req))
  if (!input.success) return problem(400, 'validation_failed')
  try {
    const view = await findMeetingPoint(await getDb(), input.data, getRouter(), new Date())
    return NextResponse.json(view, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    if (e instanceof MeetingError) return problem(e.code === 'not_found' ? 404 : 400, e.problemCode)
    throw e
  }
}
