import type { LighthouseConfig, LighthousePage } from './config'

/*
 * Plans the `lhci collect` runs (ADR 0041). Each page gets its own LHCI config so a
 * signed-in page can carry the test session cookie while public pages carry none. The cookie
 * comes from the production build's test-only sign-in route (SCM_TEST_AUTH, never enabled
 * when Clerk keys are set), so this tool shares no secret with the web app.
 */

export const TEST_SESSION_COOKIE = 'scm_test_session'

/** `name=value` of one cookie out of Set-Cookie headers, or null. */
export function cookiePair(setCookie: string[], name: string): string | null {
  for (const header of setCookie) {
    const first = header.split(';', 1)[0].trim()
    const eq = first.indexOf('=')
    if (eq > 0 && first.slice(0, eq) === name && first.length > eq + 1) return first
  }
  return null
}

/** The sign-in URL for a page's test identity, landing on the page itself. */
export function signInUrl(base: string, page: LighthousePage): string | null {
  if (!page.auth) return null
  const u = new URL('/api/test-auth', base)
  u.searchParams.set('as', page.auth)
  u.searchParams.set('next', page.path)
  return u.toString()
}

export type LhciRc = {
  ci: {
    collect: {
      url: string[]
      numberOfRuns: number
      settings: { extraHeaders?: string }
    }
  }
}

/** The LHCI config for one page. Lighthouse defaults stay: mobile emulation, simulated 4G. */
export function rcFor(
  page: LighthousePage,
  config: LighthouseConfig,
  base: string,
  cookie: string | null,
): LhciRc {
  if (page.auth && !cookie) throw new Error(`sign_in_failed: ${page.id}`)
  return {
    ci: {
      collect: {
        url: [new URL(page.path, base).toString()],
        numberOfRuns: config.runs,
        // LHCI hands settings to the Lighthouse CLI; extraHeaders is a JSON string there.
        settings: cookie ? { extraHeaders: JSON.stringify({ Cookie: cookie }) } : {},
      },
    },
  }
}
