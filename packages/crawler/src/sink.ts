import { z } from 'zod'
import { venueCandidate, type VenueCandidate } from '@scm/contract'
import { CrawlError } from './errors'
import type { FetchLike } from './http'

/*
 * Where candidates go: the venue truth service's ingest endpoint
 * (POST /internal/ingest), or memory in tests and dry runs.
 */

/**
 * The part of the ingest response the crawler uses (`IngestResponse` in @scm/contract has more).
 * `venueId` is null when the service holds the candidate for review (`ambiguous`).
 */
export const IngestResult = z.object({
  venueId: z.string().min(1).nullable(),
  outcome: z.string().min(1),
})
export type IngestResult = z.infer<typeof IngestResult>

export interface IngestSink {
  ingest(candidate: VenueCandidate): Promise<IngestResult>
}

/**
 * Calls the ingest endpoint. 5xx, 429 and network errors are retryable; other
 * 4xx are not (`ingest_rejected`, with the problem's `code` when it sent one).
 * The token goes in a header and is never logged.
 */
export function httpIngestSink(opts: {
  baseUrl: string
  token: string | undefined
  fetch?: FetchLike
  timeoutMs?: number
}): IngestSink {
  const doFetch = opts.fetch ?? fetch
  const url = `${opts.baseUrl.replace(/\/$/, '')}/internal/ingest`
  return {
    async ingest(candidate) {
      const body = JSON.stringify(venueCandidate.parse(candidate))
      let res: Response
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          },
          body,
          signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        })
      } catch {
        throw new CrawlError('ingest_unavailable', true)
      }
      if (res.status >= 500 || res.status === 429) {
        await res.body?.cancel()
        throw new CrawlError('ingest_unavailable', true)
      }
      if (!res.ok) {
        let code = 'ingest_rejected'
        try {
          const problem = (await res.json()) as { code?: unknown }
          if (typeof problem.code === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(problem.code)) {
            code = `ingest_${problem.code}`
          }
        } catch {
          // not problem+json
        }
        throw new CrawlError(code, false)
      }
      const parsed = IngestResult.safeParse(await res.json().catch(() => null))
      if (!parsed.success) throw new CrawlError('ingest_invalid_response', false)
      return parsed.data
    },
  }
}

/** Keeps candidates in memory; answers 'created' for a new sourceRef, else 'updated'. */
export function memoryIngestSink() {
  const seen = new Map<string, string>()
  const received: VenueCandidate[] = []
  const sink: IngestSink & { received: VenueCandidate[] } = {
    received,
    async ingest(candidate) {
      const c = venueCandidate.parse(candidate)
      received.push(c)
      const k = `${c.source}:${c.sourceRef}`
      const existing = seen.get(k)
      if (existing) return { venueId: existing, outcome: 'updated' }
      const venueId = `mem-${seen.size + 1}`
      seen.set(k, venueId)
      return { venueId, outcome: 'created' }
    },
  }
  return sink
}

/** Dry runs: validates and counts, sends nothing. */
export function dryRunSink(): IngestSink & { received: VenueCandidate[] } {
  const received: VenueCandidate[] = []
  return {
    received,
    async ingest(candidate) {
      received.push(venueCandidate.parse(candidate))
      return { venueId: 'dry-run', outcome: 'dry_run' }
    },
  }
}
