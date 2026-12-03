import { NextResponse, type NextRequest } from 'next/server'
import { getStorage } from '@/lib/server/storage'

/** Serves files from the local storage adapter. With R2, URLs point at R2 directly. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
  const { key } = await params
  try {
    const file = await getStorage().get(key.join('/'))
    if (!file) return new NextResponse('Not found', { status: 404 })
    return new NextResponse(Buffer.from(file.bytes), {
      headers: {
        'content-type': file.contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'",
      },
    })
  } catch {
    return new NextResponse('Not found', { status: 404 })
  }
}
