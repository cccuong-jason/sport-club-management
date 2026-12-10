import { NextResponse, type NextRequest } from 'next/server'
import { acknowledgeNotification, DomainError, resolveClubContext } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { jsonBody, problem, sameOrigin, UUID_RE } from '@/lib/server/push-routes'
import { getSession } from '@/lib/server/session'

/**
 * Push receipt (ADR 0030, 0041): the service worker showed this notification, so a pending
 * SMS fallback for it is skipped. Body: `{ clubId }` from the push payload. Idempotent;
 * someone else's notification is "not found".
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> },
) {
  if (!sameOrigin(req)) return problem(403, 'forbidden')
  const { notificationId } = await params
  const body = await jsonBody(req)
  const clubId = body?.clubId
  if (!UUID_RE.test(notificationId) || typeof clubId !== 'string' || !UUID_RE.test(clubId)) {
    return problem(400, 'validation_failed')
  }
  const session = await getSession()
  if (!session) return problem(401, 'unauthenticated')
  const db = await getDb()
  const { ctx } = await resolveClubContext(db, { userId: session.userId }, clubId)
  if (!ctx || ctx.clubId !== clubId) return problem(404, 'not_found')
  try {
    await acknowledgeNotification(db, ctx, notificationId)
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') return problem(404, 'not_found')
    throw e
  }
  return new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}
