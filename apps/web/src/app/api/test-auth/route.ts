import { NextResponse, type NextRequest } from 'next/server'
import { TEST_AUTH_COOKIE, signTestSession, testAuthEnabled } from '@/lib/server/test-auth'

/** Test-only sign-in (see lib/server/test-auth.ts). 404 unless explicitly enabled. */
export async function GET(req: NextRequest) {
  if (!testAuthEnabled()) return new NextResponse('Not found', { status: 404 })
  const as = req.nextUrl.searchParams.get('as') ?? ''
  const next = req.nextUrl.searchParams.get('next') ?? '/vi/dashboard'
  if (!/^[\w-]{1,64}$/.test(as) || !next.startsWith('/') || next.startsWith('//')) {
    return new NextResponse('Bad request', { status: 400 })
  }
  // Relative Location keeps the browser on the host it used (the cookie's host).
  const res = new NextResponse(null, { status: 303, headers: { Location: next } })
  res.cookies.set(TEST_AUTH_COOKIE, signTestSession(as), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  })
  return res
}
