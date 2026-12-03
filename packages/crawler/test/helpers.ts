import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createHttp, type FetchLike, type HttpConfig } from '../src/http'
import type { RawDocument, StoredDocument } from '../src/sources/types'
import { memoryHostLimiter } from '../src/store'

export const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

export const fixtureJson = <T = unknown>(name: string): T => JSON.parse(fixture(name)) as T

export type Call = { url: string; init: RequestInit | undefined }

/** A fetch that answers from a handler and records every call. */
export function fakeFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: Call[] = []
  // Accepts what global fetch accepts, so it also fits SDKs that take a fetch.
  const fn: FetchLike & typeof fetch & { calls: Call[] } = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, init })
      return handler(url, init)
    },
    { calls },
  )
  return fn
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

export const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })

export function testHttp(
  fetch: FetchLike,
  over: Partial<HttpConfig> = {},
  takePage?: () => Promise<boolean>,
) {
  return createHttp(
    {
      fetch,
      limiter: memoryHostLimiter(),
      userAgent: 'test-crawler/1.0',
      hostIntervalsMs: { default: 0 },
      timeoutMs: 1_000,
      maxBytes: 1_000_000,
      maxWaitMs: 60_000,
      sleep: async () => {},
      ...over,
    },
    takePage,
  )
}

/** A RawDocument as extract() would read it back from storage. */
export function stored(doc: RawDocument, related: RawDocument[] = []): StoredDocument {
  const meta = (d: RawDocument) => ({
    key: `crawl/test/${createHash('sha256').update(d.bytes).digest('hex')}.bin`,
    runId: null,
    source: d.source,
    sourceRef: d.sourceRef,
    url: d.url,
    kind: d.kind,
    contentType: d.contentType,
    byteSize: d.bytes.byteLength,
    sha256: 'x',
    httpStatus: d.httpStatus,
    fetchedAt: d.fetchedAt,
    publishedAt: d.publishedAt,
    related: [],
  })
  return {
    meta: { ...meta(doc), related: related.map((r) => meta(r).key) },
    bytes: doc.bytes,
    related: related.map((r) => ({ meta: meta(r), bytes: r.bytes })),
  }
}

export const FIXED_NOW = new Date('2026-12-03T08:00:00.000Z')
export const now = () => FIXED_NOW
