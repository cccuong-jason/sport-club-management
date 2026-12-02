import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isClerkConfigured } from '@/lib/clerk-env'

/**
 * Sign-in for automated tests only. Active when SCM_TEST_AUTH=1 and a secret
 * is set AND Clerk is not configured, so it can never shadow real auth: a
 * deployment with Clerk keys ignores it entirely.
 */
export function testAuthEnabled() {
  return (
    process.env.SCM_TEST_AUTH === '1' &&
    (process.env.SCM_TEST_AUTH_SECRET ?? '').length >= 16 &&
    !isClerkConfigured()
  )
}

export const TEST_AUTH_COOKIE = 'scm_test_session'

function mac(value: string) {
  return createHmac('sha256', process.env.SCM_TEST_AUTH_SECRET ?? '')
    .update(value)
    .digest('base64url')
}

export function signTestSession(clerkId: string) {
  return `${clerkId}.${mac(clerkId)}`
}

export function verifyTestSession(token: string | undefined): string | null {
  if (!token || !testAuthEnabled()) return null
  const i = token.lastIndexOf('.')
  if (i <= 0) return null
  const id = token.slice(0, i)
  const given = Buffer.from(token.slice(i + 1))
  const expected = Buffer.from(mac(id))
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null
}
