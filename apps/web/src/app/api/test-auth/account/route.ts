import { NextResponse, type NextRequest } from 'next/server'
import {
  signTestValue,
  TEST_AUTH_COOKIE,
  TEST_VALUES,
  testAuthEnabled,
  testValueCookie,
  verifyTestSession,
} from '@/lib/server/test-auth'

/**
 * Test-only: what the fake identity provider says of the signed-in person from now on; an empty value
 * takes it back. `sign_out` ends the test session. 404 unless test sign-in is on.
 */
export async function POST(req: NextRequest) {
  if (!testAuthEnabled()) return new NextResponse('Not found', { status: 404 })
  const as = verifyTestSession(req.cookies.get(TEST_AUTH_COOKIE)?.value)
  if (!as) return new NextResponse('Unauthorized', { status: 401 })
  const q = req.nextUrl.searchParams
  const res = new NextResponse(null, { status: 204 })
  const options = { httpOnly: true, sameSite: 'lax', path: '/' } as const
  for (const name of TEST_VALUES) {
    const value = q.get(name)
    if (value === '') res.cookies.delete(testValueCookie(name))
    else if (value !== null)
      res.cookies.set(testValueCookie(name), signTestValue(name, as, value), options)
  }
  if (q.has('sign_out')) res.cookies.delete(TEST_AUTH_COOKIE)
  return res
}
