import { getPublicCardPhoto } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { photoResponse } from '@/lib/server/photo-response'
import { getStorage } from '@/lib/server/storage'

/** The picture of a public card; a private card and a reported picture answer "not found". */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return photoResponse(async () => getPublicCardPhoto(await getDb(), getStorage(), slug))
}
