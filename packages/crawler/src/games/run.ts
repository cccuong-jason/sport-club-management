import type { ExternalGame } from '@scm/contract'
import { userAgent } from '../config'
import { CrawlError, isCrawlError } from '../errors'
import { createHttp, type FetchLike, type Http } from '../http'
import { loadRegistryConfig, pathAllowed, urlRouter } from '../registry'
import { parseRobots, isAllowed, robotsChecker } from '../robots'
import { memoryHostLimiter } from '../store'
import type { GamePage, GameParser, GameSource } from './types'
import { vmitoParser } from './vmito'

/*
 * One polite pass over a game source (ADR 0074): the listing pages, then the page of each game
 * known from before that the listing no longer shows. Nothing is stored here.
 */

export type GameRunOptions = {
  fetch: FetchLike
  /** Games of an earlier run, to learn which are gone. */
  previous?: readonly ExternalGame[]
  /** Lowers the source's request limit, never raises it. */
  maxRequests?: number
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
}

export type GameRun = {
  source: string
  games: ExternalGame[]
  /** Requests sent, robots.txt included. */
  requests: number
  /** Why the run ended early (upstream_denied, upstream_busy, budget_requests...), or null. */
  stopReason: string | null
  /** Listed games left out, by reason code. */
  skipped: Record<string, number>
  /** Games of `previous` that are no longer kept, by reason code. */
  dropped: Record<string, number>
}

const PAGE_BYTES = 4_000_000

const route = urlRouter(loadRegistryConfig(), [])

function assertOwnHost(source: GameSource, url: string) {
  const own = new URL(url).hostname === new URL(source.baseUrl).hostname
  if (!own || 'skip' in route(url)) throw new CrawlError('blocked_host', false)
}

/**
 * The guard every request of a run passes: https on the source's own host, no blocked host, the
 * request limit, no redirect followed (its target would skip the checks), and nothing more once
 * the site refused (401, 403), throttled (429) or failed.
 */
function guardedHttp(source: GameSource, o: GameRunOptions, counter: { sent: number }): Http {
  const max = Math.min(o.maxRequests ?? source.maxRequestsPerRun, source.maxRequestsPerRun)
  const http = createHttp({
    fetch: (url, init) => o.fetch(url, { ...init, redirect: 'manual' }),
    limiter: memoryHostLimiter(),
    userAgent: userAgent(),
    hostIntervalsMs: { default: source.rateLimitMs },
    timeoutMs: 30_000,
    maxBytes: PAGE_BYTES,
    // One request at a time, so a wait is never longer than the interval: always take it.
    maxWaitMs: Number.POSITIVE_INFINITY,
    sleep: o.sleep,
  })
  let refused: CrawlError | null = null
  return async (url, req) => {
    if (refused) throw refused
    assertOwnHost(source, url)
    if (counter.sent >= max) throw new CrawlError('budget_requests', false)
    counter.sent++
    try {
      const res = await http(url, req)
      if (res.status >= 300) throw new CrawlError('redirected', false)
      return res
    } catch (e) {
      // A missing page and a moved page say something about that page only.
      if (isCrawlError(e) && e.code !== 'not_found' && e.code !== 'redirected') refused = e
      throw e
    }
  }
}

const denied = (patterns: string[], path: string) =>
  patterns.length > 0 &&
  !isAllowed(
    parseRobots(['User-agent: *', ...patterns.map((p) => `Disallow: ${p}`)].join('\n')),
    'any',
    path,
  )

const count = (into: Record<string, number>, code: string, n = 1) => {
  into[code] = (into[code] ?? 0) + n
}

const parserOf = (source: GameSource): GameParser => {
  switch (source.parser) {
    case 'vmito':
      return vmitoParser(source)
  }
}

export async function runGameSource(source: GameSource, o: GameRunOptions): Promise<GameRun> {
  const now = o.now ?? (() => new Date())
  const counter = { sent: 0 }
  const http = guardedHttp(source, o, counter)
  const robots = robotsChecker(http, userAgent().split('/')[0]!)
  const parser = parserOf(source)
  const run: GameRun = {
    source: source.id,
    games: [],
    requests: 0,
    stopReason: null,
    skipped: {},
    dropped: {},
  }

  const read = async (url: string, parse: (html: string) => GamePage): Promise<GamePage> => {
    assertOwnHost(source, url)
    const u = new URL(url)
    const path = u.pathname + u.search
    if (!pathAllowed(source.allowedPaths, path) || denied(source.deniedPaths, path)) {
      throw new CrawlError('outside_allowed_paths', false)
    }
    await robots(url)
    return parse((await http(url)).text())
  }

  /** By source URL, so a game listed twice is one game. */
  const found = new Map<string, ExternalGame>()
  const previous = new Map((o.previous ?? []).map((g) => [g.sourceUrl, g]))
  try {
    for (const path of source.listingPaths) {
      const page = await read(new URL(path, source.baseUrl).href, (h) => parser.listing(h, now()))
      for (const code of page.skipped) count(run.skipped, code)
      for (const g of page.games) {
        if (found.has(g.sourceUrl)) count(run.skipped, 'duplicate')
        else found.set(g.sourceUrl, g)
      }
    }
    for (const [url, g] of previous) {
      if (found.has(url)) {
        previous.delete(url)
        continue
      }
      if (Date.parse(g.startsAt) <= now().getTime()) {
        previous.delete(url)
        count(run.dropped, 'started')
        continue
      }
      // The listing shows only the soonest games, so a missing one is asked for by its own page.
      let page: GamePage
      try {
        page = await read(url, (h) => parser.game(h, now()))
      } catch (e) {
        if (!isCrawlError(e) || (e.code !== 'not_found' && e.code !== 'redirected')) throw e
        page = { games: [], skipped: ['gone'] }
      }
      previous.delete(url)
      const still = page.games.find((x) => x.sourceUrl === url)
      if (still) found.set(url, still)
      else count(run.dropped, page.skipped[0] ?? 'gone')
    }
  } catch (e) {
    if (!isCrawlError(e)) throw e
    run.stopReason = e.code
  }
  // A game we could not ask about may be gone: better to lose it than to send people there.
  const unchecked = [...previous.keys()].filter((url) => !found.has(url)).length
  if (unchecked > 0) count(run.dropped, 'unchecked', unchecked)

  run.requests = counter.sent
  run.games = [...found.values()]
    .filter((g) => Date.parse(g.startsAt) > now().getTime())
    .sort(
      (a, b) =>
        Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.sourceUrl.localeCompare(b.sourceUrl),
    )
  return run
}
