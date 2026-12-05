import type { SocialPlatform } from '@scm/contract'
import type { BrowserDriver, BrowserSession } from './types'

/*
 * A scripted browser for tests (ADR 0033): pages by URL, each with a status, a final URL (to
 * simulate redirects to a checkpoint or login) and the HTML after each scroll.
 */

export type FakePage = {
  status?: number | null
  /** Where the browser ends up (default: the requested URL). */
  finalUrl?: string
  html: string
  /** HTML after the 1st, 2nd... scroll; scrolling past the last one returns false. */
  afterScroll?: string[]
  /** Thrown by goto (e.g. an Error named TimeoutError). */
  error?: Error
}

export type FakeBrowser = BrowserDriver & {
  calls: { platform: SocialPlatform; url: string }[]
  opened: SocialPlatform[]
  closed: number
  scrolls: number
}

export function fakeBrowserDriver(
  pages: Record<string, FakePage> | ((url: string) => FakePage | undefined),
  opts: { openError?: Error } = {},
): FakeBrowser {
  const lookup = typeof pages === 'function' ? pages : (url: string) => pages[url]
  const driver: FakeBrowser = {
    calls: [],
    opened: [],
    closed: 0,
    scrolls: 0,
    async open(platform) {
      if (opts.openError) throw opts.openError
      driver.opened.push(platform)
      let page: FakePage | undefined
      let at = 0
      const session: BrowserSession = {
        async goto(url) {
          driver.calls.push({ platform, url })
          page = lookup(url)
          at = 0
          if (page?.error) throw page.error
          if (!page) return { status: 404, url }
          return {
            status: page.status === undefined ? 200 : page.status,
            url: page.finalUrl ?? url,
          }
        },
        async scroll() {
          const next = page?.afterScroll?.[at]
          if (next === undefined) return false
          at++
          driver.scrolls++
          return true
        },
        async content() {
          if (!page) return '<html><body>Not found</body></html>'
          return at === 0 ? page.html : page.afterScroll![at - 1]!
        },
        async close() {
          driver.closed++
        },
      }
      return session
    },
  }
  return driver
}
