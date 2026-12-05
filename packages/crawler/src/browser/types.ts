import type { SocialPlatform } from '@scm/contract'

/*
 * The headless-browser port (ADR 0033). The crawler needs very little from a browser: load a
 * URL in one tab, scroll, and read the rendered HTML. Playwright implements it in
 * ./playwright.ts; tests use ./fake.ts. No stealth, no fingerprint changes, no extra tabs.
 */

export type Navigation = {
  /** HTTP status of the main document, when the browser saw one. */
  status: number | null
  /** The URL after redirects (a checkpoint or login redirect shows up here). */
  url: string
}

export interface BrowserSession {
  goto(url: string, opts: { timeoutMs: number }): Promise<Navigation>
  /** Scrolls about one viewport down; false when the page could not scroll any further. */
  scroll(): Promise<boolean>
  /** The rendered document as HTML. */
  content(): Promise<string>
  close(): Promise<void>
}

export interface BrowserDriver {
  /** The persistent session (one profile, one tab) of the platform's account. */
  open(platform: SocialPlatform): Promise<BrowserSession>
}
