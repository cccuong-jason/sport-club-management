import type { SocialPlatform } from '@scm/contract'
import { CrawlError } from '../errors'
import type { Http, HttpRequest, HttpResponse } from '../http'
import type { SocialStateStore } from '../social/state'
import { detectStop, SocialStopError } from '../social/stop'
import type { HostLimiter } from '../store'
import { inActiveHours, localDay, randomIn, type PacingConfig } from './pacing'
import type { BrowserDriver, BrowserSession, Navigation } from './types'

/*
 * The headless-browser fetcher (ADR 0033) behind the crawler's `Http` interface: a URL in,
 * the rendered HTML out. Every page load passes one guard, in this order:
 *
 *   kill switch -> platform state (halted / paused) -> active hours -> the run's page budget
 *   -> human gap (shared slot `browser:<platform>`) -> kill switch and state again
 *   -> daily navigation budget -> load -> stop check -> a few scrolls -> stop check
 *
 * A stop page (checkpoint, CAPTCHA, login wall, rate limit) halts the platform in the store and
 * throws SocialStopError. Page loads of one fetcher are serialised: one tab, one at a time.
 */

export type BrowserFetcherDeps = {
  platform: SocialPlatform
  driver: BrowserDriver
  state: SocialStateStore
  limiter: HostLimiter
  pacing: PacingConfig
  /** The env kill switch, read before every page load. */
  killSwitch: () => boolean
  now?: () => Date
  random?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (event: Record<string, unknown>) => void
}

/** `Http` request options plus the scroll count the adapter wants (capped by pacing). */
export type BrowserRequest = HttpRequest & { scrolls?: number }

export type BrowserFetcher = {
  /** A request function for one crawl run; `takePage` is the run's page budget. */
  httpFor(runId: string | null, takePage?: () => Promise<boolean>): Http
  /** Closes the browser session (if one was opened). */
  close(): Promise<void>
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const ALLOWED_HOSTS: Record<SocialPlatform, RegExp> = {
  facebook: /(^|\.)facebook\.com$/,
  tiktok: /(^|\.)tiktok\.com$/,
}

export function createBrowserFetcher(deps: BrowserFetcherDeps): BrowserFetcher {
  const now = deps.now ?? (() => new Date())
  const random = deps.random ?? Math.random
  const sleep = deps.sleep ?? realSleep
  const log = deps.log ?? (() => {})
  const { platform, pacing, state } = deps
  let session: Promise<BrowserSession> | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  async function guard() {
    if (deps.killSwitch()) throw new CrawlError('social_kill_switch', false)
    const s = await state.state(platform)
    if (s.status === 'halted') throw new CrawlError('social_source_halted', false)
    if (s.status === 'paused') throw new CrawlError('social_paused', false)
  }

  async function load(s: BrowserSession, url: string): Promise<Navigation> {
    try {
      return await s.goto(url, { timeoutMs: pacing.navigationTimeoutMs })
    } catch (e) {
      const name = (e as Error)?.name
      throw new CrawlError(name === 'TimeoutError' ? 'timeout' : 'browser_error', true)
    }
  }

  async function stopCheck(
    s: BrowserSession,
    nav: Navigation,
    runId: string | null,
  ): Promise<string> {
    const html = await s.content()
    const reason = detectStop(platform, { status: nav.status, url: nav.url, html })
    if (reason) {
      const first = await state.halt(platform, reason, runId)
      log({ event: 'social_halted', platform, reason, first })
      throw new SocialStopError(reason)
    }
    return html
  }

  async function fetchPage(
    url: string,
    req: BrowserRequest,
    runId: string | null,
    takePage?: () => Promise<boolean>,
  ): Promise<HttpResponse> {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      throw new CrawlError('unsupported_url', false)
    }
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS[platform].test(u.hostname)) {
      throw new CrawlError('unsupported_url', false)
    }
    await guard()
    if (!inActiveHours(now(), pacing.activeHours)) {
      throw new CrawlError('social_outside_hours', false)
    }
    if (takePage && !(await takePage())) throw new CrawlError('budget_pages', false)

    const wait = await deps.limiter.reserve(`browser:${platform}`, randomIn(pacing.gapMs, random))
    if (wait > pacing.maxWaitMs) throw new CrawlError('rate_limited', true)
    if (wait > 0) await sleep(wait)
    await guard()
    const day = localDay(now())
    if (!(await state.takeNavigation(platform, day, pacing.dailyNavigations))) {
      throw new CrawlError('social_budget_daily', false)
    }

    session ??= deps.driver.open(platform)
    let s: BrowserSession
    try {
      s = await session
    } catch {
      session = null
      throw new CrawlError('browser_unavailable', true)
    }
    const nav = await load(s, url)
    let html = await stopCheck(s, nav, runId)
    if (nav.status === 404 || nav.status === 410) throw new CrawlError('not_found', false)
    if (nav.status !== null && nav.status >= 500) throw new CrawlError('upstream_error', true)
    if (nav.status !== null && nav.status >= 400) throw new CrawlError('upstream_rejected', false)

    const wanted = Math.max(
      0,
      Math.min(req.scrolls ?? pacing.scrollsPerPage, pacing.scrollsPerPage),
    )
    let scrolled = 0
    for (let i = 0; i < wanted; i++) {
      await sleep(randomIn(pacing.scrollPauseMs, random))
      if (!(await s.scroll())) break
      scrolled++
    }
    if (scrolled > 0) {
      await state.addScrolls(platform, day, scrolled)
      html = await stopCheck(s, nav, runId)
    }
    const bytes = new TextEncoder().encode(html)
    return {
      url: nav.url,
      status: nav.status ?? 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      contentType: 'text/html',
      bytes,
      text: () => html,
    }
  }

  return {
    httpFor(runId, takePage) {
      return (url: string, req: BrowserRequest = {}) =>
        serial(() => fetchPage(url, req, runId, takePage))
    },
    async close() {
      const s = session
      session = null
      if (s) await (await s.catch(() => null))?.close()
    },
  }
}
