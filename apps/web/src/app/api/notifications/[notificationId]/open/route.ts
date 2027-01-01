import { NextResponse, type NextRequest } from 'next/server'
import { UUID_RE } from '@/lib/server/push-routes'
import { openNotification } from '@/lib/server/open-notification'
import { getSession } from '@/lib/server/session'

/**
 * Where a tap on a push leads (ADR 0088): public/sw.js opens this address, and the server says which page it is.
 * The middleware adds the reader's language to the relative address.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ notificationId: string }> },
) {
  const { notificationId } = await params
  const session = await getSession()
  const path = !session
    ? '/sign-in'
    : UUID_RE.test(notificationId)
      ? await openNotification(session, notificationId)
      : '/home'
  return new NextResponse(null, {
    status: 303,
    headers: { location: path, 'cache-control': 'no-store' },
  })
}
