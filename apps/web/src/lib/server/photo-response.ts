import 'server-only'
import { DomainError } from '@scm/core'

/**
 * A card picture (WebP, written by our own encoder). Never kept by a cache on the way: a card that
 * becomes private or a picture that is reported or deleted is gone with the next request.
 */
export async function photoResponse(read: () => Promise<Uint8Array>): Promise<Response> {
  try {
    return new Response(Buffer.from(await read()), {
      headers: {
        'content-type': 'image/webp',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
      },
    })
  } catch (e) {
    if (e instanceof DomainError) return new Response(null, { status: 404 })
    throw e
  }
}
