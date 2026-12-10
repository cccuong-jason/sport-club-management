import { afterEach, describe, expect, test } from 'vitest'
import {
  fakeMessenger,
  getInquiry,
  ingestCandidate,
  ingestInquiryReply,
  listInquiries,
  type VenueMessenger,
} from '@scm/core'
import type { FetchLike } from '@scm/crawler'
import { loadEnv } from '../src/env'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import {
  replyInterpreter,
  runVerificationTick,
  VERIFICATION_ACTOR,
  VERIFICATION_QUEUE,
  verificationHandler,
} from '../src/verification'

/* The verification tick on PGlite: plan, send, time out, interpret; and through pg-boss. */

const NOON = new Date('2026-12-10T05:00:00Z') // 12:00 in Ho Chi Minh City
const DAY = 86_400_000
const noNetwork: FetchLike = async () => {
  throw new Error('no network in tests')
}

let rt: Runtime | null = null
afterEach(async () => {
  await rt?.stop()
  rt = null
})

async function start(messenger: VenueMessenger, events: Record<string, unknown>[] = []) {
  rt = await createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory' }), {
    fetch: noNetwork,
    blobs: memoryContentStore(),
    messenger,
    pollingIntervalSeconds: 1,
    log: (e) => events.push(e),
  })
  return rt
}

async function seedVenue(r: Runtime, n: number) {
  const at = new Date(NOON.getTime() - 30 * DAY).toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: `node/${500 + n}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  const res = await ingestCandidate(
    r.db,
    { kind: 'service', id: 'seed' },
    {
      source: 'osm',
      sourceRef: meta.sourceRef,
      fetchedAt: at,
      observations: [
        { ...meta, field: 'name', value: `Worker Arena ${n} Omega${n}` },
        {
          ...meta,
          field: 'location',
          value: { lat: 10.7 + n * 0.05, lng: 106.7 + n * 0.05, accuracyM: 10 },
        },
        { ...meta, field: 'phone', value: `+8490${String(1_000_000 + n).padStart(7, '0')}` },
      ],
    },
    { now: new Date(at) },
  )
  return { slug: res.slug!, phone: `+8490${String(1_000_000 + n).padStart(7, '0')}` }
}

describe('verification tick', () => {
  test('plans and sends at noon, interprets the reply on the next tick', async () => {
    const m = fakeMessenger({ idPrefix: 'tick' })
    const r = await start(m)
    const v = await seedVenue(r, 1)
    const deps = { db: r.db, messenger: m, interpreter: replyInterpreter(null), inquiries: true }

    const first = await runVerificationTick({ ...deps, now: () => NOON })
    expect(first).toMatchObject({ plan: { queued: 1 }, dispatch: { sent: 1 }, failed: [] })
    expect(m.outbox[0]).toMatchObject({ to: v.phone, channel: 'zalo' })
    const [inq] = await listInquiries(r.db, VERIFICATION_ACTOR, { venueSlug: v.slug })
    expect(inq).toMatchObject({ status: 'sent', createdBy: 'service:verification-worker' })

    await ingestInquiryReply(r.db, VERIFICATION_ACTOR, {
      channel: 'zalo',
      providerReplyId: 'tick-reply-1',
      from: v.phone,
      text: '',
      quickReply: 'confirm_open',
      receivedAt: new Date(NOON.getTime() + 60_000).toISOString(),
    })
    const second = await runVerificationTick({
      ...deps,
      now: () => new Date(NOON.getTime() + 600_000),
    })
    expect(second).toMatchObject({ replies: { closedConfirmed: 1 }, failed: [] })
    expect((await getInquiry(r.db, VERIFICATION_ACTOR, inq!.id)).status).toBe('closed_confirmed')
  })

  test('outside the send window nothing is sent; unanswered inquiries time out', async () => {
    const m = fakeMessenger({ idPrefix: 'night' })
    const r = await start(m)
    await seedVenue(r, 2)
    const deps = { db: r.db, messenger: m, interpreter: replyInterpreter(null), inquiries: true }
    const night = new Date('2026-12-10T16:00:00Z') // 23:00 local
    expect(await runVerificationTick({ ...deps, now: () => night })).toMatchObject({
      plan: { queued: 1 },
      dispatch: { sent: 0, skipped: 'outside_send_window' },
    })
    await runVerificationTick({ ...deps, now: () => NOON })
    const later = await runVerificationTick({
      ...deps,
      now: () => new Date(NOON.getTime() + 3 * DAY),
    })
    expect(later).toMatchObject({ timeouts: { timedOut: 1, retriesScheduled: 1 } })
  })

  test('a failing step is logged by code and the others still run', async () => {
    const r = await start(fakeMessenger())
    const events: Record<string, unknown>[] = []
    const broken: VenueMessenger = {
      id: 'broken',
      supports: () => {
        throw new Error('boom')
      },
      send: async () => ({ ok: true, providerMessageId: 'x' }),
    }
    const res = await runVerificationTick({
      db: r.db,
      messenger: broken,
      inquiries: true,
      interpreter: replyInterpreter(null),
      now: () => NOON,
      log: (e) => events.push(e),
    })
    expect(res.failed).toEqual(['dispatch'])
    expect(res).toMatchObject({ claims: { expired: 0 }, plan: { queued: 0 } })
    expect(events).toContainEqual({
      event: 'verification_step_failed',
      step: 'dispatch',
      code: 'Error',
    })
    expect(JSON.stringify(events)).not.toContain('boom')
  })

  test('as a scheduler job, a tick with a failed step fails with its counters', async () => {
    const r = await start(fakeMessenger())
    const broken: VenueMessenger = {
      id: 'broken',
      supports: () => {
        throw new Error('boom')
      },
      send: async () => ({ ok: true, providerMessageId: 'x' }),
    }
    const ctx = { now: () => NOON, signal: new AbortController().signal, log: () => {} }
    const failing = verificationHandler({
      db: r.db,
      messenger: broken,
      inquiries: true,
      interpreter: replyInterpreter(null),
    })
    await expect(failing(ctx)).rejects.toMatchObject({
      name: 'JobError',
      code: 'steps_failed',
      result: { failed: 1, 'claims.expired': 0 },
    })
    const ok = verificationHandler({
      db: r.db,
      messenger: fakeMessenger(),
      inquiries: true,
      interpreter: replyInterpreter(null),
    })
    await expect(ok(ctx)).resolves.toMatchObject({ failed: 0, 'plan.queued': 0 })
  })

  test('by default (VENUE_INQUIRIES off) the tick never plans, sends or calls the messenger', async () => {
    let calls = 0
    const spy: VenueMessenger = {
      id: 'spy',
      supports: () => {
        calls++
        return true
      },
      send: async () => {
        calls++
        return { ok: true, providerMessageId: 'spy' }
      },
    }
    const events: Record<string, unknown>[] = []
    const r = await start(spy, events)
    await seedVenue(r, 3)
    // Directly, with the flag left out.
    const res = await runVerificationTick({
      db: r.db,
      messenger: spy,
      interpreter: replyInterpreter(null),
      now: () => NOON,
    })
    expect(res).not.toHaveProperty('plan')
    expect(res).not.toHaveProperty('dispatch')
    expect(res.failed).toEqual([])
    // Through the runtime's scheduler wiring (env default), via the queue.
    await r.boss.send(VERIFICATION_QUEUE, {})
    const deadline = Date.now() + 30_000
    while (!events.some((e) => e.event === 'verification_tick') && Date.now() < deadline) {
      await new Promise((ok) => setTimeout(ok, 200))
    }
    expect(events.find((e) => e.event === 'verification_tick')).not.toHaveProperty('plan')
    expect(calls).toBe(0)
    expect(await listInquiries(r.db, VERIFICATION_ACTOR, {})).toEqual([])
  })

  test('the pg-boss queue runs a tick', async () => {
    const events: Record<string, unknown>[] = []
    const r = await start(fakeMessenger(), events)
    await r.boss.send(VERIFICATION_QUEUE, {})
    const deadline = Date.now() + 30_000
    while (!events.some((e) => e.event === 'verification_tick') && Date.now() < deadline) {
      await new Promise((ok) => setTimeout(ok, 200))
    }
    expect(events.find((e) => e.event === 'verification_tick')).toMatchObject({ failed: [] })
  })
})
