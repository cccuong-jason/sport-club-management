import { describe, expect, test } from 'vitest'
import type { VenueCandidate } from '@scm/contract'
import { CrawlError } from '../src/errors'
import { dryRunSink, httpIngestSink, memoryIngestSink } from '../src/sink'
import { fakeFetch, json } from './helpers'

const candidate: VenueCandidate = {
  source: 'osm',
  sourceRef: 'way/1',
  fetchedAt: '2026-12-03T08:00:00.000Z',
  observations: [
    {
      field: 'name',
      value: 'Alpha Football Pitch',
      source: 'osm',
      sourceRef: 'way/1',
      observedAt: '2026-12-01T00:00:00.000Z',
      fetchedAt: '2026-12-03T08:00:00.000Z',
      evidenceKey: null,
      extractor: 'osm-v1',
      extractorConfidence: 0.9,
    },
  ],
}

const TOKEN = 'internal-token-not-real'

describe('httpIngestSink', () => {
  test('posts the candidate with the token in a header and returns the result', async () => {
    const f = fakeFetch(() => json({ venueId: 'v1', outcome: 'created' }))
    const sink = httpIngestSink({ baseUrl: 'http://api.test/', token: TOKEN, fetch: f })
    expect(await sink.ingest(candidate)).toEqual({ venueId: 'v1', outcome: 'created' })
    const call = f.calls[0]!
    expect(call.url).toBe('http://api.test/internal/ingest')
    expect(call.init!.method).toBe('POST')
    expect((call.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
    expect(JSON.parse(String(call.init!.body))).toEqual(candidate)
  })

  test('accepts the service response for a candidate held for review', async () => {
    const f = fakeFetch(() =>
      json({
        outcome: 'ambiguous',
        venueId: null,
        slug: null,
        insertedObservations: 0,
        reviewId: '00000000-0000-4000-8000-000000000001',
      }),
    )
    const sink = httpIngestSink({ baseUrl: 'http://api.test', token: TOKEN, fetch: f })
    expect(await sink.ingest(candidate)).toEqual({ venueId: null, outcome: 'ambiguous' })
  })

  test('an invalid candidate is never sent', async () => {
    const f = fakeFetch(() => json({}))
    const sink = httpIngestSink({ baseUrl: 'http://api.test', token: TOKEN, fetch: f })
    await expect(sink.ingest({ ...candidate, observations: [] })).rejects.toThrow()
    expect(f.calls).toHaveLength(0)
  })

  test.each([
    [500, {}, 'ingest_unavailable', true],
    [503, {}, 'ingest_unavailable', true],
    [429, {}, 'ingest_unavailable', true],
    [400, { code: 'validation_failed' }, 'ingest_validation_failed', false],
    [401, { code: 'unauthorized' }, 'ingest_unauthorized', false],
    [409, { code: 'Not A Code!' }, 'ingest_rejected', false],
    [422, 'not json', 'ingest_rejected', false],
  ])('HTTP %i -> %s', async (status, body, code, retryable) => {
    const f = fakeFetch(() =>
      typeof body === 'string' ? new Response(body, { status }) : json(body, status),
    )
    const err = await httpIngestSink({ baseUrl: 'http://api.test', token: TOKEN, fetch: f })
      .ingest(candidate)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CrawlError)
    expect(err).toMatchObject({ code, retryable })
    expect((err as Error).message).not.toContain(TOKEN)
  })

  test('network errors are retryable; malformed answers are not', async () => {
    const down = httpIngestSink({
      baseUrl: 'http://api.test',
      token: undefined,
      fetch: fakeFetch(() => Promise.reject(new TypeError('fetch failed'))),
    })
    await expect(down.ingest(candidate)).rejects.toMatchObject({
      code: 'ingest_unavailable',
      retryable: true,
    })
    const odd = httpIngestSink({
      baseUrl: 'http://api.test',
      token: undefined,
      fetch: fakeFetch(() => json({ ok: true })),
    })
    await expect(odd.ingest(candidate)).rejects.toMatchObject({ code: 'ingest_invalid_response' })
  })

  test('without a token no authorization header is sent', async () => {
    const f = fakeFetch(() => json({ venueId: 'v1', outcome: 'created' }))
    await httpIngestSink({ baseUrl: 'http://api.test', token: undefined, fetch: f }).ingest(
      candidate,
    )
    expect(f.calls[0]!.init!.headers).not.toHaveProperty('authorization')
  })
})

describe('memory sinks', () => {
  test('memory sink creates then updates by source ref', async () => {
    const s = memoryIngestSink()
    expect(await s.ingest(candidate)).toEqual({ venueId: 'mem-1', outcome: 'created' })
    expect(await s.ingest(candidate)).toEqual({ venueId: 'mem-1', outcome: 'updated' })
    expect(
      await s.ingest({
        ...candidate,
        sourceRef: 'way/2',
        observations: candidate.observations.map((o) => ({ ...o, sourceRef: 'way/2' })),
      }),
    ).toEqual({ venueId: 'mem-2', outcome: 'created' })
    expect(s.received).toHaveLength(3)
  })

  test('dry-run sink validates and sends nothing', async () => {
    const s = dryRunSink()
    expect(await s.ingest(candidate)).toEqual({ venueId: 'dry-run', outcome: 'dry_run' })
    await expect(s.ingest({ ...candidate, observations: [] })).rejects.toThrow()
  })
})
