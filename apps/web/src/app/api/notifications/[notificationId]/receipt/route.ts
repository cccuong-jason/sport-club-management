import { NextResponse, type NextRequest } from 'next/server'
import { acknowledgeNotification, DomainError } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { problem, sameOrigin, UUID_RE } from '@/lib/server/push-routes'
import { getSession } from '@/lib/server/session'

/**
 * Push receipt (ADR 0030, 0041): the service worker showed this notification, so a pending
 * SMS fallback for it is skipped. For people without a club too (ADR 0086). Idempotent; someone
 * else's notification is "not found".
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> },
) {
  if (!sameOrigin(req)) return problem(403, 'forbidden')
  const { notificationId } = await params
  if (!UUID_RE.test(notificationId)) return problem(400, 'validation_failed')
  const session = await getSession()
  if (!session) return problem(401, 'unauthenticated')
  try {
    await acknowledgeNotification(await getDb(), { userId: session.userId }, notificationId)
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') return problem(404, 'not_found')
    throw e
  }
  return new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}
