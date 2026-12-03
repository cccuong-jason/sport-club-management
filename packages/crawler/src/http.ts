import { CrawlError } from './errors'
import type { HostLimiter } from './store'

/*
 * Every outbound request of the crawler goes through here: per-host spacing,
 * the run's page budget, a timeout, a size cap, a generic User-Agent, and
 * HTTP status mapped to crawl error codes (retryable or not).
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type HttpConfig = {
  fetch: FetchLike
  limiter: HostLimiter
  userAgent: string
  /** Minimum spacing between requests to a host, by hostname; `default` for the rest. */
  hostIntervalsMs: Record<string, number>
  timeoutMs: number
  maxBytes: number
  /** Longest wait for a host slot before giving the job back to the queue. */
  maxWaitMs: number
  sleep?: (ms: number) => Promise<void>
}

export type HttpRequest = {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  /** Per-request overrides. */
  timeoutMs?: number
  maxBytes?: number
  /** Counts against the run's page budget (default true). robots.txt does not. */
  countsAsPage?: boolean
}

export type HttpResponse = {
  url: string
  status: number
  headers: Headers
  contentType: string
  bytes: Uint8Array
  text(): string
}

export type Http = (url: string, req?: HttpRequest) => Promise<HttpResponse>

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Builds the request function for one job. `takePage` is the run's page budget
 * (false = spent); omit it for requests outside a run.
 */
export function createHttp(cfg: HttpConfig, takePage?: () => Promise<boolean>): Http {
  const sleep = cfg.sleep ?? realSleep
  return async (url, req = {}) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      throw new CrawlError('unsupported_url', false)
    }
    if (takePage && req.countsAsPage !== false && !(await takePage())) {
      throw new CrawlError('budget_pages', false)
    }
    const interval = cfg.hostIntervalsMs[u.hostname] ?? cfg.hostIntervalsMs.default ?? 1000
    const wait = await cfg.limiter.reserve(u.hostname, interval)
    if (wait > cfg.maxWaitMs) throw new CrawlError('rate_limited', true)
    if (wait > 0) await sleep(wait)

    let res: Response
    try {
      res = await cfg.fetch(url, {
        method: req.method ?? 'GET',
        headers: { 'user-agent': cfg.userAgent, ...req.headers },
        body: req.body,
        redirect: 'follow',
        signal: AbortSignal.timeout(req.timeoutMs ?? cfg.timeoutMs),
      })
    } catch (e) {
      const name = (e as Error)?.name
      throw new CrawlError(
        name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error',
        true,
      )
    }

    if (res.status === 429 || res.status === 503 || res.status === 504) {
      await res.body?.cancel()
      throw new CrawlError('upstream_busy', true)
    }
    if (res.status >= 500) {
      await res.body?.cancel()
      throw new CrawlError('upstream_error', true)
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel()
      throw new CrawlError('upstream_denied', false)
    }
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel()
      throw new CrawlError('not_found', false)
    }
    if (res.status >= 400) {
      await res.body?.cancel()
      throw new CrawlError('upstream_rejected', false)
    }

    const bytes = await readCapped(res, req.maxBytes ?? cfg.maxBytes)
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    return {
      url: res.url || url,
      status: res.status,
      headers: res.headers,
      contentType,
      bytes,
      text: () => decodeText(bytes, res.headers.get('content-type')),
    }
  }
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? 'NaN')
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel()
    throw new CrawlError('too_large', false)
  }
  if (!res.body) return new Uint8Array(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new CrawlError('too_large', false)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

function decodeText(bytes: Uint8Array, contentType: string | null): string {
  const charset = /charset=([\w-]+)/i.exec(contentType ?? '')?.[1]?.toLowerCase() ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}
