import { getOwnCardPhoto } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { photoResponse } from '@/lib/server/photo-response'
import { getSession } from '@/lib/server/session'
import { getStorage } from '@/lib/server/storage'

/** The viewer's own card picture. */
export async function GET() {
  const session = await getSession()
  if (!session) return new Response(null, { status: 401 })
  return photoResponse(async () =>
    getOwnCardPhoto(await getDb(), getStorage(), { userId: session.userId }),
  )
}
