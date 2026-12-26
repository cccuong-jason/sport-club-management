/**
 * Remote venue verification against real Postgres (PGlite + PostGIS) with the real
 * migrations, grants and RLS: inquiries (send, replies, interpretation, SLA, retries,
 * manual calls), owner claims (codes, limits, conflicts, owner edits), player reports
 * (weights, bursts, reliability from ground truth) and the access rules.
 */
import type { VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ingestCandidate, recordVenueObservations, type VenueActor } from '../src/venue-truth'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG as CFG,
  claimCodeHasher,
  createInquiry,
  createReport,
  decideClaim,
  decideReport,
  dispatchInquiries,
  expireInquiries,
  expireStaleClaims,
  fakeMessenger as makeFakeMessenger,
  getInquiry,
  getVerifyQueuePage,
  ingestInquiryReply,
  listClaimReviews,
  listInquiries,
  listMyClaims,
  listReportReviews,
  logInquiryCall,
  planInquiryTasks,
  processInquiryReplies,
  recordInquiryOutcome,
  requestClaim,
  revokeClaim,
  rulesReplyInterpreter,
  sendInquiry,
  submitOwnerEdit,
  unconfiguredMessenger,
  verifyClaim,
  withVerificationWriter,
  withdrawClaim,
  type FakeMessenger,
  type InquiryReplyInterpreter,
  type UserActor,
} from '../src/venue-verification'
import {
  fakeSmsProvider,
  smsOtpSender,
  unconfiguredOtpSender,
  type FakeSmsProvider,
  type OtpSender,
  type SmsSendResult,
} from '../src/sms'
import { createTestDb, firstRow, seedUser, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-10T05:00:00Z') // 12:00 in Ho Chi Minh City
const H = 3_600_000
const DAY = 86_400_000
const at = (ms: number) => new Date(NOW.getTime() + ms)

const service: VenueActor = { kind: 'service', id: 'verifier' }
const op: VenueActor = { kind: 'operator', id: 'op-1' }
const hasher = claimCodeHasher('test-secret-'.padEnd(40, 'x'))
const rules = rulesReplyInterpreter()

let t: TestDb
let venueSeq = 0

async function count(table: string, where = 'true') {
  const r = await t.raw.execute(sql.raw(`select count(*)::int as n from ${table} where ${where}`))
  return firstRow<{ n: number }>(r).n
}

async function row<T>(query: ReturnType<typeof sql>) {
  return firstRow<T>(await t.raw.execute(query))
}

type SeededVenue = { id: string; slug: string; phone: string; zalo: string; sourceRef: string }

/** A venue with a name, a location and (optionally) phone and Zalo facts. */
async function seedVenue(
  opts: { phone?: boolean; zalo?: boolean; observedAt?: Date } = {},
): Promise<SeededVenue> {
  const n = ++venueSeq
  const phone = `+849${String(10_000_000 + n).slice(-8)}`
  const zalo = `+848${String(10_000_000 + n).slice(-8)}`
  const observedAt = (opts.observedAt ?? new Date(NOW.getTime() - 10 * DAY)).toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: `node/${900_000 + n}`,
    observedAt,
    fetchedAt: observedAt,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  // Contacts come from Google Places: claim codes go only to a number it lists (ADR 0030).
  const place = { ...meta, source: 'google_places' as const, sourceRef: `place-${900_000 + n}` }
  const observations: VenueCandidate['observations'] = [
    { ...meta, field: 'name', value: `Verification Arena ${n} Zeta${n}` },
    {
      ...meta,
      field: 'location',
      value: { lat: 10 + n * 0.05, lng: 106 + n * 0.05, accuracyM: 10 },
    },
  ]
  if (opts.phone !== false) observations.push({ ...place, field: 'phone', value: phone })
  if (opts.zalo) observations.push({ ...place, field: 'zalo', value: zalo })
  const r = await ingestCandidate(
    t.db,
    { kind: 'service', id: 'crawler' },
    { source: 'osm', sourceRef: meta.sourceRef, fetchedAt: observedAt, observations },
    { now: new Date(observedAt) },
  )
  expect(r.outcome).toBe('created')
  return { id: r.venueId!, slug: r.slug!, phone, zalo, sourceRef: place.sourceRef }
}

async function seedAccount(name: string, ageDays = 365): Promise<UserActor> {
  const id = await seedUser(t, `${name}-${++venueSeq}`)
  await t.raw.execute(
    sql`update users set created_at = ${new Date(NOW.getTime() - ageDays * DAY).toISOString()}::timestamptz where id = ${id}`,
  )
  return { kind: 'user', id }
}

const venueRow = (id: string) =>
  row<{
    status: string
    phone_unreachable_count: number
    owner_claimed: boolean
    last_verified_at: Date | null
  }>(
    sql`select status, phone_unreachable_count, owner_claimed, last_verified_at from venues where id = ${id}`,
  )

const taskOf = (venueId: string) =>
  row<{
    id: string
    status: string
    outcome: string | null
    claim_expires_at: string | null
    priority: number
  }>(
    sql`select id, status, outcome, claim_expires_at, priority from verification_tasks
        where venue_id = ${venueId} and kind = 'zalo_inquiry' order by created_at desc limit 1`,
  )

let messengerSeq = 0
/** A fake messenger with provider ids unique across the shared test database. */
function fakeMessenger(opts: Parameters<typeof makeFakeMessenger>[0] = {}): FakeMessenger {
  return makeFakeMessenger({ idPrefix: `m${++messengerSeq}`, ...opts })
}

/** Runs `fn` against a database of its own (for tests that read global queue order). */
async function isolated(fn: () => Promise<void>) {
  const fresh = await createTestDb()
  const prev = t
  t = fresh
  try {
    await fn()
  } finally {
    t = prev
    await fresh.close()
  }
}

/** The error text including causes (drizzle wraps driver errors). */
async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (err) {
    const parts: string[] = []
    for (let e: unknown = err; e instanceof Error; e = e.cause) parts.push(e.message)
    return parts.join(' | ')
  }
  throw new Error('expected a failure')
}

/** Claim codes go by SMS (ADR 0030): a fake provider behind the real OTP sender. */
type FakeOtp = { otp: OtpSender; provider: FakeSmsProvider }
let otpSeq = 0
function fakeOtp(...outcomes: SmsSendResult[]): FakeOtp {
  const provider = fakeSmsProvider({ idPrefix: `otp${++otpSeq}` }).respond(...outcomes)
  return { provider, otp: smsOtpSender({ provider }) }
}
/** The six-digit code in the last SMS sent. */
const otpCode = (m: FakeOtp) => /\b(\d{6})\b/.exec(m.provider.sent.at(-1)!.text)![1]!

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

// ---------------------------------------------------------------------------

describe('inquiries: create, send, reply, interpret', () => {
  test('creates a draft, then sends it; the task is held until the reply deadline', async () => {
    const v = await seedVenue({ zalo: true })
    const m = fakeMessenger()
    const draft = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: false },
      { messenger: m, now: NOW },
    )
    expect(draft).toMatchObject({
      status: 'draft',
      channel: 'zalo',
      recipient: v.zalo,
      templateVersion: 1,
      attempt: 1,
      params: { venueName: expect.stringContaining('Verification Arena') },
      createdBy: 'operator:op-1',
    })
    expect(m.outbox).toHaveLength(0)
    const sent = await sendInquiry(t.db, op, draft.id, { messenger: m, now: NOW })
    expect(sent.status).toBe('sent')
    expect(sent.replyDueAt).toBe(at(3 * DAY).toISOString())
    expect(m.outbox[0]).toMatchObject({
      channel: 'zalo',
      to: v.zalo,
      templateId: 'venue_confirm_details',
      trackingId: draft.id,
    })
    const task = await taskOf(v.id)
    expect(task.status).toBe('claimed')
    expect(new Date(task.claim_expires_at!).toISOString()).toBe(sent.replyDueAt)
    await expect(sendInquiry(t.db, op, draft.id, { messenger: m, now: NOW })).rejects.toMatchObject(
      {
        problemCode: 'inquiry_invalid_transition',
      },
    )
    expect(m.outbox).toHaveLength(1)
  })

  test('zalo falls back to the phone; sms uses the phone; no contact is refused', async () => {
    const v = await seedVenue()
    const i = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    expect(i.recipient).toBe(v.phone)
    const bare = await seedVenue({ phone: false })
    await expect(
      createInquiry(
        t.db,
        op,
        { venueSlug: bare.slug, channel: 'sms', templateId: 'venue_confirm_details', send: true },
        { messenger: fakeMessenger(), now: NOW },
      ),
    ).rejects.toMatchObject({ problemCode: 'no_contact_for_channel', code: 'conflict' })
  })

  test('one active inquiry per venue; unknown venue; unsupported channel', async () => {
    const v = await seedVenue()
    const m = fakeMessenger()
    await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: true },
      { messenger: m, now: NOW },
    )
    await expect(
      createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'sms', templateId: 'venue_confirm_details', send: true },
        { messenger: m, now: NOW },
      ),
    ).rejects.toMatchObject({ problemCode: 'inquiry_active_exists' })
    await expect(
      createInquiry(
        t.db,
        op,
        {
          venueSlug: 'no-such-venue',
          channel: 'zalo',
          templateId: 'venue_confirm_details',
          send: false,
        },
        { messenger: m, now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: true },
        { messenger: unconfiguredMessenger, now: NOW },
      ),
    ).rejects.toMatchObject({ problemCode: 'messenger_not_configured' })
  })

  test('a quick-reply confirmation verifies the venue with operator_inquiry observations as evidence', async () => {
    const v = await seedVenue({ zalo: true })
    const m = fakeMessenger({ idPrefix: `quick-${venueSeq}` })
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: true },
      { messenger: m, now: NOW },
    )
    expect((await venueRow(v.id)).status).toBe('unverified')

    const reply = {
      channel: 'zalo' as const,
      providerReplyId: `r-${inq.id}`,
      inReplyTo: `quick-${venueSeq}-1`,
      from: v.zalo,
      text: '',
      quickReply: 'confirm_open' as const,
      receivedAt: at(H).toISOString(),
    }
    expect(await ingestInquiryReply(t.db, service, reply, { now: at(H) })).toEqual({
      status: 'recorded',
      inquiryId: inq.id,
    })
    expect(await ingestInquiryReply(t.db, service, reply, { now: at(H) })).toEqual({
      status: 'duplicate',
      inquiryId: inq.id,
    })

    const res = await processInquiryReplies(t.db, service, rules, { now: at(2 * H) })
    expect(res).toMatchObject({ processed: 1, closedConfirmed: 1, failed: 0 })
    const detail = await getInquiry(t.db, op, inq.id)
    expect(detail.status).toBe('closed_confirmed')
    expect(detail.evidence.map((e) => e.field).sort()).toEqual(['status', 'zalo'])
    expect(detail.events.map((e) => e.kind)).toEqual([
      'inquiry_created',
      'inquiry_sent',
      'inquiry_reply_received',
      'inquiry_reply_interpreted',
    ])
    const obs = await row<{ n: number; src: string }>(
      sql`select count(*)::int as n, min(source::text) as src from observations where source_ref = ${`venue_inquiry:${inq.id}`}`,
    )
    expect(obs).toEqual({ n: 2, src: 'operator_inquiry' })
    const venue = await venueRow(v.id)
    expect(venue.status).toBe('verified')
    expect(venue.phone_unreachable_count).toBe(0)
    expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'answered' })

    // Replays of the job do nothing more.
    expect(await processInquiryReplies(t.db, service, rules, { now: at(3 * H) })).toMatchObject({
      processed: 0,
    })
    expect(await count('observations', `source_ref = 'venue_inquiry:${inq.id}'`)).toBe(2)
  })

  test('a free-text closure makes the venue possibly_closed', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'sms', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await ingestInquiryReply(
      t.db,
      service,
      {
        channel: 'sms',
        providerReplyId: `x-${inq.id}`,
        from: v.phone,
        text: 'san da dong cua roi',
        receivedAt: at(H).toISOString(),
      },
      { now: at(H) },
    )
    await processInquiryReplies(t.db, service, rules, { now: at(H) })
    expect((await getInquiry(t.db, op, inq.id)).status).toBe('closed_confirmed')
    const fact = await row<{ value: unknown }>(
      sql`select value from venue_facts where venue_id = ${v.id} and field = 'status'`,
    )
    expect(fact.value).toBe('closed')
    expect((await venueRow(v.id)).status).toBe('possibly_closed')
  })

  test('a wrong-number reply counts against the contact; unclear replies wait for an operator', async () => {
    const v = await seedVenue()
    const m = fakeMessenger()
    const a = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: m, now: NOW },
    )
    await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `w-${a.id}`,
      from: v.phone,
      text: 'nham so roi ban oi',
      receivedAt: at(H).toISOString(),
    })
    expect(await processInquiryReplies(t.db, service, rules, { now: at(H) })).toMatchObject({
      wrongNumber: 1,
    })
    expect((await getInquiry(t.db, op, a.id)).status).toBe('wrong_number')
    expect((await venueRow(v.id)).phone_unreachable_count).toBe(1)
    expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'unreachable' })

    const b = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: m, now: at(2 * H) },
    )
    expect(b.attempt).toBe(1) // a new task
    await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `u-${b.id}`,
      from: v.phone,
      text: 'gia 500k mot gio',
      receivedAt: at(3 * H).toISOString(),
    })
    expect(await processInquiryReplies(t.db, service, rules, { now: at(3 * H) })).toMatchObject({
      unclear: 1,
    })
    expect(await processInquiryReplies(t.db, service, rules, { now: at(4 * H) })).toMatchObject({
      processed: 0,
    })
    expect((await getInquiry(t.db, op, b.id)).status).toBe('replied')

    // The operator reads it and records the answer (with a price).
    const price = {
      pitchType: '7',
      dayType: 'any',
      from: '17:00',
      to: '22:00',
      amountVnd: 500_000,
      unit: 'hour',
    }
    const done = await recordInquiryOutcome(
      t.db,
      op,
      b.id,
      { outcome: 'answered', answers: [{ field: 'price', value: price }] },
      { now: at(5 * H) },
    )
    expect(done.status).toBe('closed_confirmed')
    expect((await venueRow(v.id)).phone_unreachable_count).toBe(0)
    // Answered on Zalo (at the listed phone): the number is on Zalo.
    const fields = (await getInquiry(t.db, op, b.id)).evidence.map((e) => e.field).sort()
    expect(fields).toEqual(['price', 'status', 'zalo'])
  })

  test('a reply matched by phone, a late reply after no_reply, an unmatched reply', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await expireInquiries(t.db, service, { now: at(3 * DAY) })
    expect((await getInquiry(t.db, op, inq.id)).status).toBe('no_reply')
    const r = await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `late-${inq.id}`,
      from: v.phone,
      text: 'van hoat dong nhe',
      receivedAt: at(4 * DAY).toISOString(),
    })
    expect(r).toEqual({ status: 'recorded', inquiryId: inq.id })
    await processInquiryReplies(t.db, service, rules, { now: at(4 * DAY) })
    const after = await getInquiry(t.db, op, inq.id)
    expect(after.status).toBe('closed_confirmed')
    expect(after.nextAttemptAt).toBeNull()

    expect(
      await ingestInquiryReply(t.db, service, {
        channel: 'zalo',
        providerReplyId: 'nobody',
        from: '+84999000111',
        text: 'hello',
        receivedAt: NOW.toISOString(),
      }),
    ).toEqual({ status: 'unmatched', inquiryId: null })
    // Same number, other channel: not matched either.
    expect(
      await ingestInquiryReply(t.db, service, {
        channel: 'sms',
        providerReplyId: 'other-ch',
        from: v.phone,
        text: 'hello',
        receivedAt: at(4 * DAY).toISOString(),
      }),
    ).toEqual({ status: 'unmatched', inquiryId: null })
    // A reply to a finished inquiry is recorded and changes nothing.
    expect(
      await ingestInquiryReply(t.db, service, {
        channel: 'zalo',
        providerReplyId: `again-${inq.id}`,
        from: v.phone,
        text: 'cam on',
        receivedAt: at(5 * DAY).toISOString(),
      }),
    ).toEqual({ status: 'recorded', inquiryId: inq.id })
    expect((await getInquiry(t.db, op, inq.id)).status).toBe('closed_confirmed')
  })

  test('two concurrent interpretation jobs apply a reply once', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `c-${inq.id}`,
      from: v.phone,
      text: '',
      quickReply: 'confirm_open',
      receivedAt: at(H).toISOString(),
    })
    const results = await Promise.all([
      processInquiryReplies(t.db, service, rules, { now: at(H) }),
      processInquiryReplies(t.db, service, rules, { now: at(H) }),
    ])
    expect(results.reduce((n, r) => n + r.closedConfirmed, 0)).toBe(1)
    expect(
      await count(
        'verification_events',
        `inquiry_id = '${inq.id}' and kind = 'inquiry_reply_interpreted'`,
      ),
    ).toBe(1)
  })

  test('an interpreter failure is counted and retried later', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `f-${inq.id}`,
      from: v.phone,
      text: 'hello',
      receivedAt: at(H).toISOString(),
    })
    const broken: InquiryReplyInterpreter = {
      id: 'broken',
      interpret: async () => {
        throw new Error('model down')
      },
    }
    expect(await processInquiryReplies(t.db, service, broken, { now: at(H) })).toMatchObject({
      failed: 1,
      processed: 0,
    })
    const invalid: InquiryReplyInterpreter = {
      id: 'sloppy',
      interpret: async () => ({
        verdict: 'confirmed',
        answers: [
          { field: 'pitch_count', value: 'many', confidence: 0.9 },
          { field: 'lighting', value: true, confidence: 0.9 },
        ],
        interpreter: 'sloppy',
      }),
    }
    expect(await processInquiryReplies(t.db, service, invalid, { now: at(2 * H) })).toMatchObject({
      closedConfirmed: 1,
    })
    const fields = (await getInquiry(t.db, op, inq.id)).evidence.map((e) => e.field).sort()
    expect(fields).toEqual(['lighting', 'status', 'zalo'])
  })
})

describe('inquiries: send failures', () => {
  test('an invalid recipient finishes the inquiry as wrong_number', async () => {
    const v = await seedVenue()
    const m = fakeMessenger({ respond: () => ({ ok: false, reason: 'not_on_channel' }) })
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: m, now: NOW },
    )
    expect(inq.status).toBe('wrong_number')
    expect((await venueRow(v.id)).phone_unreachable_count).toBe(1)
    expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'unreachable' })
  })

  test('a provider outage keeps the draft and refuses with messenger_unavailable', async () => {
    const v = await seedVenue()
    const m = fakeMessenger({
      respond: () => ({ ok: false, reason: 'unavailable', providerCode: 'http_503' }),
    })
    await expect(
      createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
        { messenger: m, now: NOW },
      ),
    ).rejects.toMatchObject({ problemCode: 'messenger_unavailable', code: 'unavailable' })
    const [draft] = await listInquiries(t.db, op, { venueSlug: v.slug })
    expect(draft!.status).toBe('draft')
    const detail = await getInquiry(t.db, op, draft!.id)
    expect(detail.events.at(-1)).toMatchObject({
      kind: 'inquiry_send_failed',
      payload: { reason: 'unavailable', providerCode: 'http_503' },
    })
    m.respond = () => ({ ok: true, providerMessageId: 'later' })
    expect((await sendInquiry(t.db, op, draft!.id, { messenger: m, now: at(H) })).status).toBe(
      'sent',
    )
  })

  test('three wrong numbers in a row make the venue possibly_closed', async () => {
    const v = await seedVenue()
    const m = fakeMessenger({ respond: () => ({ ok: false, reason: 'invalid_recipient' }) })
    for (let i = 0; i < 3; i++) {
      await createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
        { messenger: m, now: at(i * H) },
      )
    }
    const venue = await venueRow(v.id)
    expect(venue.phone_unreachable_count).toBe(3)
    expect(venue.status).toBe('possibly_closed')
  })
})

describe('inquiries: SLA, retries and the dispatcher', () => {
  test('timeout at the exact deadline, retries with backoff, then the task is exhausted', () =>
    isolated(async () => {
      const v = await seedVenue()
      const m = fakeMessenger()
      const first = await createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: true },
        { messenger: m, now: NOW },
      )
      const due = new Date(first.replyDueAt!)
      expect(await expireInquiries(t.db, service, { now: new Date(due.getTime() - 1) })).toEqual({
        timedOut: 0,
        retriesScheduled: 0,
        exhausted: 0,
      })
      expect(await expireInquiries(t.db, service, { now: due })).toEqual({
        timedOut: 1,
        retriesScheduled: 1,
        exhausted: 0,
      })
      const timedOut = await getInquiry(t.db, op, first.id)
      expect(timedOut.status).toBe('no_reply')
      expect(timedOut.nextAttemptAt).toBe(new Date(due.getTime() + 2 * DAY).toISOString())
      expect(await expireInquiries(t.db, service, { now: due })).toMatchObject({ timedOut: 0 })

      // Before the backoff ends the dispatcher leaves the task alone (it may send others).
      const early = await dispatchInquiries(t.db, service, {
        messenger: m,
        now: new Date(due.getTime() + DAY),
        limit: 50,
      })
      expect((await listInquiries(t.db, op, { venueSlug: v.slug })).length).toBe(1)

      // After the backoff: attempt 2 (in the local send window).
      const retryAt = new Date(timedOut.nextAttemptAt!)
      await dispatchInquiries(t.db, service, { messenger: m, now: retryAt, limit: 50 })
      const [second] = await listInquiries(t.db, op, { venueSlug: v.slug })
      expect(second).toMatchObject({ attempt: 2, status: 'sent', channel: 'zalo' })
      expect(early.skipped).toBeNull()

      // Attempt 2 times out, attempt 3 times out: exhausted.
      await expireInquiries(t.db, service, { now: new Date(second!.replyDueAt!) })
      const next = (await getInquiry(t.db, op, second!.id)).nextAttemptAt!
      await dispatchInquiries(t.db, service, { messenger: m, now: new Date(next), limit: 50 })
      const [third] = await listInquiries(t.db, op, { venueSlug: v.slug })
      expect(third!.attempt).toBe(3)
      expect(
        await expireInquiries(t.db, service, { now: new Date(third!.replyDueAt!) }),
      ).toMatchObject({ exhausted: 1 })
      expect((await getInquiry(t.db, op, third!.id)).nextAttemptAt).toBeNull()
      expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'no_answer' })
      expect((await venueRow(v.id)).phone_unreachable_count).toBe(1)
    }))

  test('the operator can record no_reply, which schedules a retry like the SLA', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    const r = await recordInquiryOutcome(
      t.db,
      op,
      inq.id,
      { outcome: 'no_reply', answers: [] },
      { now: at(H) },
    )
    expect(r.status).toBe('no_reply')
    expect(r.nextAttemptAt).toBe(at(H + 2 * DAY).toISOString())
    await expect(
      recordInquiryOutcome(
        t.db,
        op,
        inq.id,
        { outcome: 'no_reply', answers: [] },
        { now: at(2 * H) },
      ),
    ).rejects.toMatchObject({ problemCode: 'inquiry_invalid_transition' })
    const done = await recordInquiryOutcome(
      t.db,
      op,
      inq.id,
      { outcome: 'wrong_number', answers: [] },
      { now: at(3 * H) },
    )
    expect(done.status).toBe('wrong_number')
    await expect(
      recordInquiryOutcome(
        t.db,
        op,
        inq.id,
        { outcome: 'answered', answers: [{ field: 'lighting', value: true }] },
        { now: at(4 * H) },
      ),
    ).rejects.toMatchObject({ problemCode: 'inquiry_invalid_transition' })
    await expect(
      recordInquiryOutcome(t.db, op, '00000000-0000-4000-8000-000000000000', {
        outcome: 'wrong_number',
        answers: [],
      }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('operator answers are validated against the ingest contract', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await expect(
      recordInquiryOutcome(
        t.db,
        op,
        inq.id,
        { outcome: 'answered', answers: [{ field: 'phone', value: '0912' }] },
        { now: at(H) },
      ),
    ).rejects.toMatchObject({
      code: 'validation_failed',
      message: expect.stringContaining('answers.'),
    })
    expect((await getInquiry(t.db, op, inq.id)).status).toBe('sent')
  })

  test('the planner queues worthy venues only; the dispatcher respects window, limit and contacts', async () => {
    await isolated(async () => {
      const a = await seedVenue({ zalo: true })
      const b = await seedVenue()
      const noContact = await seedVenue({ phone: false })
      const unreachable = await seedVenue()
      await t.raw.execute(
        sql`update venues set phone_unreachable_count = 3 where id = ${unreachable.id}`,
      )
      const recent = await seedVenue()
      await t.raw.execute(
        sql`update venues set last_verified_at = ${at(-5 * DAY).toISOString()}::timestamptz where id = ${recent.id}`,
      )
      await t.raw.execute(sql`update venues set demand_weight = 5 where id = ${b.id}`)

      expect(await planInquiryTasks(t.db, service, { now: NOW })).toEqual({ queued: 2 })
      expect(await planInquiryTasks(t.db, service, { now: NOW })).toEqual({ queued: 0 })
      const queued = await t.raw.execute(
        sql`select venue_id, priority from verification_tasks where kind = 'zalo_inquiry' order by priority desc`,
      )
      const ids = (queued.rows as { venue_id: string }[]).map((r) => r.venue_id)
      expect(ids).toEqual([b.id, a.id])
      expect(ids).not.toContain(noContact.id)

      const m = fakeMessenger()
      expect(
        await dispatchInquiries(t.db, service, {
          messenger: m,
          now: new Date('2026-12-10T14:00:00Z'),
        }),
      ).toMatchObject({ skipped: 'outside_send_window', sent: 0 })
      expect(
        await dispatchInquiries(t.db, service, { messenger: unconfiguredMessenger, now: NOW }),
      ).toMatchObject({ skipped: 'messenger_not_configured' })
      expect(
        await dispatchInquiries(t.db, service, { messenger: m, now: NOW, limit: 1 }),
      ).toMatchObject({ sent: 1 })
      expect(m.outbox[0]!.to).toBe(b.phone) // highest priority first
      expect(await dispatchInquiries(t.db, service, { messenger: m, now: NOW })).toMatchObject({
        sent: 1,
      })
      expect(m.outbox[1]!.to).toBe(a.zalo)
      expect(await dispatchInquiries(t.db, service, { messenger: m, now: NOW })).toMatchObject({
        sent: 0,
      })

      // A task on a venue whose contact disappeared is closed as not applicable.
      await t.raw.execute(
        sql`insert into verification_tasks (venue_id, kind, scope, priority, created_by) values (${noContact.id}, 'zalo_inquiry', '', 9, 'operator:x')`,
      )
      expect(await dispatchInquiries(t.db, service, { messenger: m, now: NOW })).toMatchObject({
        sent: 0,
      })
      expect(await taskOf(noContact.id)).toMatchObject({
        status: 'done',
        outcome: 'not_applicable',
      })

      // A failing provider stops the run.
      const c = await seedVenue()
      await planInquiryTasks(t.db, service, { now: NOW })
      const down = fakeMessenger({ respond: () => ({ ok: false, reason: 'unavailable' }) })
      expect(await dispatchInquiries(t.db, service, { messenger: down, now: NOW })).toMatchObject({
        failed: 1,
        sent: 0,
      })
      expect((await listInquiries(t.db, op, { venueSlug: c.slug }))[0]!.status).toBe('draft')
    })
  })
})

describe('inquiries: manual phone calls', () => {
  test('an answered call records observations and answers the task', async () => {
    const v = await seedVenue()
    const call = await logInquiryCall(
      t.db,
      op,
      {
        venueSlug: v.slug,
        outcome: 'answered',
        answers: [
          { field: 'status', value: 'open' },
          { field: 'pitch_types', value: ['7', '5'] },
        ],
      },
      { now: NOW },
    )
    expect(call).toMatchObject({
      channel: 'phone_call_log',
      status: 'closed_confirmed',
      recipient: v.phone,
      templateId: null,
    })
    const evidence = (await getInquiry(t.db, op, call.id)).evidence.map((e) => e.field).sort()
    expect(evidence).toEqual(['phone', 'pitch_types', 'status'])
    expect((await venueRow(v.id)).status).toBe('verified')
    expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'answered' })
  })

  test('a call while a Zalo inquiry waits is fine; an unanswered call schedules a retry', async () => {
    const v = await seedVenue()
    await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    const call = await logInquiryCall(
      t.db,
      op,
      { venueSlug: v.slug, outcome: 'no_reply', recipient: '+84911222333', answers: [] },
      { now: at(H) },
    )
    expect(call).toMatchObject({ status: 'no_reply', recipient: '+84911222333', attempt: 2 })
  })

  test('a wrong number by phone counts; no phone listed is refused', async () => {
    const v = await seedVenue()
    expect(
      (
        await logInquiryCall(
          t.db,
          op,
          { venueSlug: v.slug, outcome: 'wrong_number', answers: [] },
          { now: NOW },
        )
      ).status,
    ).toBe('wrong_number')
    expect((await venueRow(v.id)).phone_unreachable_count).toBe(1)
    const bare = await seedVenue({ phone: false })
    await expect(
      logInquiryCall(
        t.db,
        op,
        { venueSlug: bare.slug, outcome: 'no_reply', answers: [] },
        { now: NOW },
      ),
    ).rejects.toMatchObject({
      problemCode: 'no_contact_for_channel',
    })
  })
})

// ---------------------------------------------------------------------------

describe('owner claims', () => {
  const deps = (m: FakeOtp, now = NOW) => ({ otp: m.otp, hasher, now })

  test('request -> code by SMS to the listed mobile -> verified owner (venue status owner_claimed)', async () => {
    const v = await seedVenue({ zalo: true })
    const owner = await seedAccount('owner')
    const m = fakeOtp()
    const claim = await requestClaim(t.db, owner, v.slug, { channel: 'sms' }, deps(m))
    expect(claim).toMatchObject({
      status: 'pending_code',
      channel: 'sms',
      attemptsLeft: 5,
      codesLeft: 2,
    })
    // The listed phone, not the Zalo number: codes go by SMS (ADR 0030).
    expect(claim.destinationMasked).toBe(`${v.phone.slice(0, 3)}******${v.phone.slice(-3)}`)
    expect(m.provider.sent).toHaveLength(1)
    expect(m.provider.sent[0]!.to).toBe(v.phone)
    expect(m.provider.sent[0]!.text).toMatch(
      /^Ma xac nhan chu san .+: \d{6}\. Ma het han sau 15 phut\./,
    )
    const sms = await row<{
      purpose: string
      message_key: string
      claim_id: string
      destination_masked: string
      status: string
    }>(
      sql`select purpose, message_key, claim_id, destination_masked, status from sms_messages where claim_id = ${claim.id}`,
    )
    expect(sms).toEqual({
      purpose: 'otp',
      message_key: 'VenueClaim.codeMessage.v1',
      claim_id: claim.id,
      destination_masked: claim.destinationMasked,
      status: 'accepted',
    })
    // The code itself is stored nowhere in clear.
    const stored0 = await t.raw.execute(
      sql`select * from sms_messages where claim_id = ${claim.id}`,
    )
    expect(JSON.stringify(stored0)).not.toContain(otpCode(m))
    const stored = await row<{ code_hash: string }>(
      sql`select code_hash from venue_claims where id = ${claim.id}`,
    )
    expect(stored.code_hash).not.toContain(otpCode(m))

    const verified = await verifyClaim(t.db, owner, claim.id, otpCode(m), {
      hasher,
      now: at(60_000),
    })
    expect(verified).toMatchObject({ status: 'verified', attemptsLeft: 0, codeExpiresAt: null })
    const venue = await venueRow(v.id)
    expect(venue).toMatchObject({ owner_claimed: true, status: 'owner_claimed' })
    expect(await listMyClaims(t.db, owner)).toHaveLength(1)
  })

  test('wrong codes use attempts; exhausted and expired codes are refused; resend resets', async () => {
    const v = await seedVenue()
    const u = await seedAccount('guesser')
    const m = fakeOtp()
    const claim = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m))
    const right = otpCode(m)
    const wrong = right === '000000' ? '000001' : '000000'
    for (let i = 0; i < 5; i++) {
      await expect(
        verifyClaim(t.db, u, claim.id, wrong, { hasher, now: NOW }),
      ).rejects.toMatchObject({ problemCode: 'claim_code_invalid', code: 'forbidden' })
    }
    await expect(verifyClaim(t.db, u, claim.id, right, { hasher, now: NOW })).rejects.toMatchObject(
      { problemCode: 'claim_attempts_exhausted' },
    )
    expect(
      await count(
        'verification_events',
        `claim_id = '${claim.id}' and kind = 'claim_code_rejected'`,
      ),
    ).toBe(5)

    const again = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m, at(H)))
    expect(again).toMatchObject({ id: claim.id, attemptsLeft: 5, codesLeft: 1 })
    const code2 = otpCode(m)
    const expiresAt = new Date(again.codeExpiresAt!)
    await expect(
      verifyClaim(t.db, u, claim.id, code2, { hasher, now: expiresAt }),
    ).rejects.toMatchObject({ problemCode: 'claim_code_expired' })
    expect(
      (
        await verifyClaim(t.db, u, claim.id, code2, {
          hasher,
          now: new Date(expiresAt.getTime() - 1),
        })
      ).status,
    ).toBe('verified')
    await expect(
      verifyClaim(t.db, u, claim.id, code2, { hasher, now: at(H) }),
    ).rejects.toMatchObject({ problemCode: 'claim_not_pending' })
  })

  test("another user's claim is not found for every claimant action", async () => {
    const v = await seedVenue()
    const a = await seedAccount('a')
    const b = await seedAccount('b')
    const m = fakeOtp()
    const claim = await requestClaim(t.db, a, v.slug, { channel: 'sms' }, deps(m))
    await expect(
      verifyClaim(t.db, b, claim.id, otpCode(m), { hasher, now: NOW }),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(withdrawClaim(t.db, b, claim.id, { now: NOW })).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(
      submitOwnerEdit(
        t.db,
        b,
        claim.id,
        { answers: [{ field: 'lighting', value: true }] },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    expect(await listMyClaims(t.db, b)).toEqual([])
    expect((await verifyClaim(t.db, a, claim.id, otpCode(m), { hasher, now: NOW })).status).toBe(
      'verified',
    )
  })

  test('a second claimant with the right code goes to review; approving revokes the first', async () => {
    const v = await seedVenue()
    const first = await seedAccount('first')
    const second = await seedAccount('second')
    const m = fakeOtp()
    const c1 = await requestClaim(t.db, first, v.slug, { channel: 'sms' }, deps(m))
    await verifyClaim(t.db, first, c1.id, otpCode(m), { hasher, now: NOW })
    const c2 = await requestClaim(t.db, second, v.slug, { channel: 'sms' }, deps(m, at(H)))
    const r2 = await verifyClaim(t.db, second, c2.id, otpCode(m), { hasher, now: at(H) })
    expect(r2.status).toBe('under_review')
    expect((await venueRow(v.id)).owner_claimed).toBe(true)

    const reviews = await listClaimReviews(t.db, op)
    const review = reviews.find((r) => r.id === c2.id)!
    expect(review.claimant.userId).toBe(second.id)
    expect(review.claimant.name).toMatch(/^second-/)
    expect(review.competing).toEqual([
      expect.objectContaining({ id: c1.id, status: 'verified', userId: first.id }),
    ])
    expect(JSON.stringify(review)).not.toMatch(/@example\.test/)

    const approved = await decideClaim(
      t.db,
      op,
      c2.id,
      { decision: 'approve', reason: 'documents_checked' },
      { now: at(2 * H) },
    )
    expect(approved.status).toBe('verified')
    expect(approved.competing).toEqual([])
    const old = await row<{ status: string; revoke_reason: string }>(
      sql`select status, revoke_reason from venue_claims where id = ${c1.id}`,
    )
    expect(old).toEqual({ status: 'revoked', revoke_reason: 'conflict_resolved' })
    expect(await count('venue_claims', `venue_id = '${v.id}' and status = 'verified'`)).toBe(1)
    await expect(
      decideClaim(t.db, op, c2.id, { decision: 'reject', reason: 'other' }),
    ).rejects.toMatchObject({ problemCode: 'claim_not_reviewable' })
  })

  test('reject a reviewed claim; revoke and withdraw; terminal claims cannot be revoked', async () => {
    const v = await seedVenue()
    const a = await seedAccount('ra')
    const b = await seedAccount('rb')
    const m = fakeOtp()
    const ca = await requestClaim(t.db, a, v.slug, { channel: 'sms' }, deps(m))
    await verifyClaim(t.db, a, ca.id, otpCode(m), { hasher, now: NOW })
    const cb = await requestClaim(t.db, b, v.slug, { channel: 'sms' }, deps(m))
    await verifyClaim(t.db, b, cb.id, otpCode(m), { hasher, now: NOW })
    expect(
      (
        await decideClaim(
          t.db,
          op,
          cb.id,
          { decision: 'reject', reason: 'insufficient_evidence' },
          { now: NOW },
        )
      ).status,
    ).toBe('rejected')

    const revoked = await revokeClaim(t.db, op, ca.id, 'fraud', { now: at(H) })
    expect(revoked.status).toBe('revoked')
    const venue = await venueRow(v.id)
    expect(venue.owner_claimed).toBe(false)
    expect(venue.status).not.toBe('owner_claimed')
    await expect(revokeClaim(t.db, op, ca.id, 'other')).rejects.toMatchObject({
      problemCode: 'claim_not_revocable',
    })
    await expect(
      revokeClaim(t.db, op, '00000000-0000-4000-8000-000000000000', 'other'),
    ).rejects.toMatchObject({ code: 'not_found' })

    const c = await requestClaim(t.db, a, v.slug, { channel: 'sms' }, deps(m, at(2 * H)))
    expect((await withdrawClaim(t.db, a, c.id, { now: at(2 * H) })).status).toBe('revoked')
    await expect(withdrawClaim(t.db, a, c.id, { now: at(2 * H) })).rejects.toMatchObject({
      problemCode: 'claim_not_revocable',
    })
  })

  test('owner edits become owner observations, weighed by the truth model', async () => {
    const v = await seedVenue()
    const owner = await seedAccount('editor')
    const m = fakeOtp()
    const c = await requestClaim(t.db, owner, v.slug, { channel: 'sms' }, deps(m))
    await expect(
      submitOwnerEdit(
        t.db,
        owner,
        c.id,
        { answers: [{ field: 'lighting', value: true }] },
        { now: NOW },
      ),
    ).rejects.toMatchObject({
      problemCode: 'claim_not_verified',
    })
    await verifyClaim(t.db, owner, c.id, otpCode(m), { hasher, now: NOW })
    const price = {
      pitchType: '5',
      dayType: 'weekend',
      from: '06:00',
      to: '22:00',
      amountVnd: 350_000,
      unit: 'hour',
    }
    const r = await submitOwnerEdit(
      t.db,
      owner,
      c.id,
      {
        answers: [
          { field: 'price', value: price },
          { field: 'lighting', value: true },
        ],
      },
      { now: at(H) },
    )
    expect(r).toEqual({ insertedObservations: 2 })
    const src = await row<{ n: number }>(
      sql`select count(*)::int as n from observations where source = 'owner' and source_ref = ${`venue_claim:${c.id}`}`,
    )
    expect(src.n).toBe(2)
    expect(await count('verification_evidence', `claim_id = '${c.id}'`)).toBe(2)
    const fact = await row<{ value: { amountVnd: number }; confidence: number }>(
      sql`select value, confidence from venue_facts where venue_id = ${v.id} and field = 'price'`,
    )
    expect(fact.value.amountVnd).toBe(350_000)
    expect(fact.confidence).toBeLessThan(1)
    await expect(
      submitOwnerEdit(
        t.db,
        owner,
        c.id,
        { answers: [{ field: 'pitch_count', value: 0 }] },
        { now: at(H) },
      ),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  test('rate limits: per claim, per venue per day, per user per day, active claims per user', async () => {
    const m = fakeOtp()
    // Per claim: 3 codes.
    const v1 = await seedVenue()
    const u1 = await seedAccount('resender')
    for (let i = 0; i < 3; i++)
      await requestClaim(t.db, u1, v1.slug, { channel: 'sms' }, deps(m, at(i * 60_000)))
    await expect(
      requestClaim(t.db, u1, v1.slug, { channel: 'sms' }, deps(m, at(4 * 60_000))),
    ).rejects.toMatchObject({
      problemCode: 'claim_rate_limited',
      code: 'too_many_requests',
    })
    // Per venue per day: 5 codes (3 above + 2 by others), the 6th refused; next day fine.
    for (const name of ['p', 'q'])
      await requestClaim(t.db, await seedAccount(name), v1.slug, { channel: 'sms' }, deps(m, at(H)))
    const late = await seedAccount('late')
    await expect(
      requestClaim(t.db, late, v1.slug, { channel: 'sms' }, deps(m, at(2 * H))),
    ).rejects.toMatchObject({ problemCode: 'claim_rate_limited' })
    expect(
      (await requestClaim(t.db, late, v1.slug, { channel: 'sms' }, deps(m, at(25 * H)))).status,
    ).toBe('pending_code')
    // Active claims per user: 3.
    const collector = await seedAccount('collector')
    for (let i = 0; i < 3; i++)
      await requestClaim(t.db, collector, (await seedVenue()).slug, { channel: 'sms' }, deps(m))
    await expect(
      requestClaim(t.db, collector, (await seedVenue()).slug, { channel: 'sms' }, deps(m)),
    ).rejects.toMatchObject({ problemCode: 'claim_rate_limited' })
    // Per user per day: 5 codes across venues.
    const busy = await seedAccount('busy')
    const vb = await seedVenue()
    const vc = await seedVenue()
    for (let i = 0; i < 3; i++)
      await requestClaim(t.db, busy, vb.slug, { channel: 'sms' }, deps(m, at(i)))
    for (let i = 0; i < 2; i++)
      await requestClaim(t.db, busy, vc.slug, { channel: 'sms' }, deps(m, at(10 + i)))
    await expect(
      requestClaim(t.db, busy, vc.slug, { channel: 'sms' }, deps(m, at(20))),
    ).rejects.toMatchObject({ problemCode: 'claim_rate_limited' })
  })

  test('verified owners cannot request again; no contact; provider failures roll back', async () => {
    const v = await seedVenue()
    const u = await seedAccount('again')
    const m = fakeOtp()
    const c = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m))
    await verifyClaim(t.db, u, c.id, otpCode(m), { hasher, now: NOW })
    await expect(requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m))).rejects.toMatchObject({
      problemCode: 'claim_active_exists',
    })

    const bare = await seedVenue({ phone: false })
    await expect(
      requestClaim(t.db, u, bare.slug, { channel: 'sms' }, deps(m)),
    ).rejects.toMatchObject({ problemCode: 'no_contact_for_channel' })

    const v2 = await seedVenue()
    const before = await count('venue_claims')
    const bad = fakeOtp({ ok: false, failure: 'invalid_number', providerCode: '108' })
    await expect(
      requestClaim(t.db, u, v2.slug, { channel: 'sms' }, deps(bad)),
    ).rejects.toMatchObject({ problemCode: 'no_contact_for_channel' })
    const down = fakeOtp({ ok: false, failure: 'unavailable', providerCode: 'http_503' })
    await expect(
      requestClaim(t.db, u, v2.slug, { channel: 'sms' }, deps(down)),
    ).rejects.toMatchObject({ problemCode: 'messenger_unavailable' })
    expect(await count('venue_claims')).toBe(before)
    expect(await count('verification_events', `venue_id = '${v2.id}'`)).toBe(0)
    await expect(
      requestClaim(
        t.db,
        u,
        v2.slug,
        { channel: 'sms' },
        { otp: unconfiguredOtpSender, hasher, now: NOW },
      ),
    ).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
  })

  test('two simultaneous right codes on one venue: one verified, one under review', async () => {
    const v = await seedVenue()
    const a = await seedAccount('race-a')
    const b = await seedAccount('race-b')
    const ma = fakeOtp()
    const mb = fakeOtp()
    const ca = await requestClaim(t.db, a, v.slug, { channel: 'sms' }, deps(ma))
    const cb = await requestClaim(t.db, b, v.slug, { channel: 'sms' }, deps(mb))
    const [ra, rb] = await Promise.all([
      verifyClaim(t.db, a, ca.id, otpCode(ma), { hasher, now: NOW }),
      verifyClaim(t.db, b, cb.id, otpCode(mb), { hasher, now: NOW }),
    ])
    expect([ra.status, rb.status].sort()).toEqual(['under_review', 'verified'])
    expect(await count('venue_claims', `venue_id = '${v.id}' and status = 'verified'`)).toBe(1)
  })

  test('two simultaneous requests by one user create one claim', async () => {
    const v = await seedVenue()
    const u = await seedAccount('double')
    const m = fakeOtp()
    const [x, y] = await Promise.all([
      requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m)),
      requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m)),
    ])
    expect(x.id).toBe(y.id)
    expect(await count('venue_claims', `venue_id = '${v.id}'`)).toBe(1)
  })

  describe('a code goes only to a number a claimant cannot have written (ADR 0030)', () => {
    let mobileSeq = 0
    const mobile = () => `+8497${String(1_000_000 + ++mobileSeq)}`

    /** Another source states the venue's phone (a new observation, one venue). */
    async function statePhone(
      v: SeededVenue,
      source: VenueCandidate['source'],
      value: string,
      when: Date,
      sourceRef = v.sourceRef,
    ) {
      const meta = {
        source,
        sourceRef,
        observedAt: when.toISOString(),
        fetchedAt: when.toISOString(),
        evidenceKey: null,
        extractor: null,
        extractorConfidence: null,
      }
      await recordVenueObservations(t.db, service, v.id, [{ ...meta, field: 'phone', value }], {
        now: when,
      })
    }

    const listedPhone = async (v: SeededVenue) =>
      (
        await row<{ value: string }>(
          sql`select value from venue_facts where venue_id = ${v.id} and field = 'phone'`,
        )
      ).value

    const refused = async (u: UserActor, v: SeededVenue, now = NOW) => {
      const m = fakeOtp()
      const err = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m, now)).then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toMatchObject({ problemCode: 'no_contact_for_channel' })
      expect(m.provider.sent).toHaveLength(0)
      return err as Error
    }

    test("a player's report never receives the code", async () => {
      const v = await seedVenue({ phone: false })
      const u = await seedAccount('reports-own')
      const own = mobile()
      await createReport(t.db, u, v.slug, { kind: 'wrong_phone', proposed: own }, { now: NOW })
      expect(await listedPhone(v)).toBe(own)
      const err = await refused(u, v)
      expect(err.message).not.toMatch(/\d{4}/)
      expect(await count('venue_claims', `venue_id = '${v.id}'`)).toBe(0)
      expect(await count('sms_messages', `destination_masked like '%${own.slice(-3)}'`)).toBe(0)
    })

    test('nor does a reported number that a call or an operator then confirmed', async () => {
      const v = await seedVenue({ phone: false })
      const u = await seedAccount('confirmed')
      const own = mobile()
      await createReport(t.db, u, v.slug, { kind: 'wrong_phone', proposed: own }, { now: NOW })
      const call = await logInquiryCall(
        t.db,
        op,
        {
          venueSlug: v.slug,
          outcome: 'answered',
          answers: [{ field: 'status', value: 'open' }],
        },
        { now: at(H) },
      )
      expect(call.recipient).toBe(own)
      await refused(u, v, at(2 * H))
      for (const source of ['zalo_inquiry', 'operator', 'owner', 'osm', 'web_page'] as const) {
        await statePhone(v, source, own, at(2 * H), `later:${source}:${v.id}`)
      }
      await refused(u, v, at(3 * H))
    })

    test('a trusted number still gets the code when the reported one is listed', async () => {
      const v = await seedVenue()
      const u = await seedAccount('outvoted')
      const own = mobile()
      await createReport(t.db, u, v.slug, { kind: 'wrong_phone', proposed: own }, { now: NOW })
      await logInquiryCall(
        t.db,
        op,
        {
          venueSlug: v.slug,
          recipient: own,
          outcome: 'answered',
          answers: [{ field: 'status', value: 'open' }],
        },
        { now: at(H) },
      )
      expect(await listedPhone(v)).toBe(own)
      const m = fakeOtp()
      await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m, at(2 * H)))
      expect(m.provider.sent.map((s) => s.to)).toEqual([v.phone])
    })

    test('a resend follows the trusted number; a code sent to a replaced one is void', async () => {
      const v = await seedVenue()
      const u = await seedAccount('moved')
      const m = fakeOtp()
      const c = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m))
      const oldCode = otpCode(m)
      const next = mobile()
      await statePhone(v, 'google_places', next, at(60_000))
      const attempt = (code: string, ms: number) =>
        verifyClaim(t.db, u, c.id, code, { hasher, now: at(ms) })
      await expect(attempt(oldCode, 120_000)).rejects.toMatchObject({
        problemCode: 'claim_code_expired',
      })
      expect((await venueRow(v.id)).owner_claimed).toBe(false)
      await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m, at(180_000)))
      expect(m.provider.sent.map((s) => s.to)).toEqual([v.phone, next])
      expect((await attempt(otpCode(m), 240_000)).status).toBe('verified')
    })

    test('a pending code whose number has no trusted source is void', async () => {
      const v = await seedVenue({ phone: false })
      const u = await seedAccount('pending-before')
      const own = mobile()
      await statePhone(v, 'player_report', own, NOW)
      // A claim issued before this rule existed.
      const id = '01900000-0000-7000-8000-00000000c1a1'
      await t.raw.execute(sql`
        insert into venue_claims (id, venue_id, user_id, status, channel, destination, code_hash, code_expires_at, codes_sent)
        values (${id}, ${v.id}, ${u.id}, 'pending_code', 'sms', ${own}, ${hasher.hash(id, '123456')},
          ${at(15 * 60_000).toISOString()}::timestamptz, 1)`)
      await expect(
        verifyClaim(t.db, u, id, '123456', { hasher, now: at(60_000) }),
      ).rejects.toMatchObject({ problemCode: 'claim_code_expired' })
    })

    test('observations of a merged venue count; a source on probation does not', async () => {
      const v = await seedVenue({ phone: false })
      const member = await seedVenue()
      const u = await seedAccount('merged')
      await refused(u, v)
      await t.raw.execute(sql`update venues set merged_into_id = ${v.id} where id = ${member.id}`)
      const m = fakeOtp()
      await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(m))
      expect(m.provider.sent.map((s) => s.to)).toEqual([member.phone])

      const p = await seedVenue()
      await t.raw.execute(sql`
        insert into crawl_sources (id, adapter, candidate_source, rate_limit_ms, trust)
        values ('claim_probation', 'google_places', 'google_places', 1000, 'probation')`)
      await t.raw.execute(sql`alter table observations disable trigger user`)
      await t.raw.execute(
        sql`update observations set origin = 'claim_probation' where venue_id = ${p.id}`,
      )
      await t.raw.execute(sql`alter table observations enable trigger user`)
      await refused(u, p)
    })
  })

  test('abandoned pending claims expire', async () => {
    const v = await seedVenue()
    const u = await seedAccount('abandon')
    const c = await requestClaim(t.db, u, v.slug, { channel: 'sms' }, deps(fakeOtp()))
    const expires = new Date(c.codeExpiresAt!)
    expect(
      (await expireStaleClaims(t.db, service, { now: new Date(expires.getTime() + 24 * H - 1) }))
        .expired,
    ).toBe(0)
    expect(
      (await expireStaleClaims(t.db, service, { now: new Date(expires.getTime() + 24 * H) }))
        .expired,
    ).toBeGreaterThanOrEqual(1)
    const r = await row<{ status: string; code_hash: string | null }>(
      sql`select status, code_hash from venue_claims where id = ${c.id}`,
    )
    expect(r).toEqual({ status: 'expired', code_hash: null })
  })
})

// ---------------------------------------------------------------------------

describe('player reports', () => {
  test('a report with a correction becomes a low-weight observation and raises inquiry priority', async () => {
    const v = await seedVenue()
    const u = await seedAccount('reporter', 15)
    const r = await createReport(
      t.db,
      u,
      v.slug,
      { kind: 'closed', proposed: 'closed' },
      { now: NOW },
    )
    expect(r).toMatchObject({ kind: 'closed', status: 'applied', venueSlug: v.slug })
    const o = await row<{ source: string; weight: number; reporter_user_id: string }>(
      sql`select source::text, weight, reporter_user_id from observations where source_ref = ${`venue_report:${r.id}`}`,
    )
    expect(o).toEqual({ source: 'player_report', weight: 0.25, reporter_user_id: u.id })
    expect(await count('verification_evidence', `report_id = '${r.id}'`)).toBe(1)
    // One weak report does not close a venue.
    expect((await venueRow(v.id)).status).not.toBe('possibly_closed')
    expect((await taskOf(v.id)).status).toBe('open')
  })

  test('a bare report makes no observation but keeps the fact snapshot', async () => {
    const v = await seedVenue()
    const u = await seedAccount('bare')
    const r = await createReport(t.db, u, v.slug, { kind: 'wrong_phone' }, { now: NOW })
    expect(await count('observations', `source_ref = 'venue_report:${r.id}'`)).toBe(0)
    const snap = await row<{ fact_snapshot: unknown }>(
      sql`select fact_snapshot from venue_reports where id = ${r.id}`,
    )
    expect(snap.fact_snapshot).toEqual([{ factKey: '', value: v.phone }])
  })

  test('idempotency key replays; duplicates and the daily limit are refused', async () => {
    const v = await seedVenue()
    const u = await seedAccount('idem')
    const first = await createReport(
      t.db,
      u,
      v.slug,
      { kind: 'wrong_price' },
      { now: NOW, idempotencyKey: 'key-00000001' },
    )
    const replay = await createReport(
      t.db,
      u,
      v.slug,
      { kind: 'wrong_price' },
      { now: at(H), idempotencyKey: 'key-00000001' },
    )
    expect(replay.id).toBe(first.id)
    await expect(
      createReport(t.db, u, v.slug, { kind: 'wrong_price' }, { now: at(H) }),
    ).rejects.toMatchObject({ problemCode: 'report_duplicate', code: 'conflict' })
    // Exactly 24 h later it is not a duplicate any more.
    expect(
      (await createReport(t.db, u, v.slug, { kind: 'wrong_price' }, { now: at(24 * H) })).status,
    ).toBe('applied')

    const spammer = await seedAccount('spammer')
    for (let i = 0; i < 10; i++) {
      await createReport(
        t.db,
        spammer,
        (await seedVenue()).slug,
        { kind: 'wrong_phone' },
        { now: at(i) },
      )
    }
    await expect(
      createReport(
        t.db,
        spammer,
        (await seedVenue()).slug,
        { kind: 'wrong_phone' },
        { now: at(20) },
      ),
    ).rejects.toMatchObject({
      problemCode: 'report_rate_limited',
      code: 'too_many_requests',
    })
    await expect(
      createReport(
        t.db,
        spammer,
        'no-such-venue',
        { kind: 'closed', proposed: 'closed' },
        { now: at(30) },
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a burst of new accounts holds reports for review', async () => {
    const v = await seedVenue()
    const results = []
    for (let i = 0; i < 4; i++) {
      results.push(
        await createReport(
          t.db,
          await seedAccount(`fresh${i}`, 1),
          v.slug,
          { kind: 'closed', proposed: 'closed' },
          { now: at(i * H) },
        ),
      )
    }
    expect(results.map((r) => r.status)).toEqual([
      'applied',
      'applied',
      'pending_review',
      'pending_review',
    ])
    // Old accounts are not part of a burst.
    expect(
      (
        await createReport(
          t.db,
          await seedAccount('veteran', 400),
          v.slug,
          { kind: 'closed', proposed: 'closed' },
          { now: at(5 * H) },
        )
      ).status,
    ).toBe('applied')
    const held = (await listReportReviews(t.db, op)).filter((r) => r.venueId === v.id)
    expect(held).toHaveLength(2)
    expect(held[0]).toMatchObject({ holdReason: 'burst', weight: 0.025, reliability: 0.5 })
    expect(held[0]!.accountAgeDays).toBeGreaterThan(1)
    expect(held[0]!.accountAgeDays).toBeLessThan(1.2)
    expect(await count('observations', `venue_id = '${v.id}' and source = 'player_report'`)).toBe(3)

    const applied = await decideReport(
      t.db,
      op,
      held[0]!.id,
      { decision: 'apply' },
      { now: at(6 * H) },
    )
    expect(applied.status).toBe('applied')
    expect(await count('observations', `venue_id = '${v.id}' and source = 'player_report'`)).toBe(4)
    const dismissed = await decideReport(
      t.db,
      op,
      held[1]!.id,
      { decision: 'dismiss' },
      { now: at(6 * H) },
    )
    expect(dismissed).toMatchObject({ status: 'dismissed', outcome: 'refuted' })
    const rel = await row<{ refuted: number }>(
      sql`select refuted from reporter_reliability where user_id = ${dismissed.reporterUserId}`,
    )
    expect(rel.refuted).toBe(1)
    await expect(decideReport(t.db, op, held[1]!.id, { decision: 'apply' })).rejects.toMatchObject({
      problemCode: 'report_not_reviewable',
    })
    await expect(
      decideReport(t.db, op, '00000000-0000-4000-8000-000000000000', { decision: 'apply' }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('an unreliable reporter is held; reliability is learned from inquiry ground truth', async () => {
    const liar = await seedAccount('liar')
    await t.raw.execute(
      sql`insert into reporter_reliability (user_id, confirmed, refuted) values (${liar.id}, 0, 6)`,
    )
    const v = await seedVenue()
    expect(
      (await createReport(t.db, liar, v.slug, { kind: 'closed', proposed: 'closed' }, { now: NOW }))
        .status,
    ).toBe('pending_review')

    const honest = await seedAccount('honest')
    const price = {
      pitchType: '7' as const,
      dayType: 'any' as const,
      from: '17:00',
      to: '22:00',
      amountVnd: 600_000,
      unit: 'hour' as const,
    }
    const pr = await createReport(
      t.db,
      honest,
      v.slug,
      { kind: 'wrong_price', proposed: price },
      { now: NOW },
    )
    const closedReport = await createReport(
      t.db,
      honest,
      v.slug,
      { kind: 'closed', proposed: 'closed' },
      { now: NOW },
    )

    // The venue answers: open, and the price the honest player said.
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: true },
      { messenger: fakeMessenger(), now: at(H) },
    )
    await recordInquiryOutcome(
      t.db,
      op,
      inq.id,
      {
        outcome: 'answered',
        answers: [
          { field: 'status', value: 'open' },
          { field: 'price', value: { ...price, amountVnd: 610_000 } },
        ],
      },
      { now: at(2 * H) },
    )

    const outcomes = await t.raw.execute(
      sql`select id, outcome from venue_reports where venue_id = ${v.id} order by created_at`,
    )
    const byId = Object.fromEntries(
      (outcomes.rows as { id: string; outcome: string }[]).map((r) => [r.id, r.outcome]),
    )
    expect(byId[pr.id]).toBe('confirmed')
    expect(byId[closedReport.id]).toBe('refuted')
    const rel = await row<{ confirmed: number; refuted: number }>(
      sql`select confirmed, refuted from reporter_reliability where user_id = ${honest.id}`,
    )
    expect(rel).toEqual({ confirmed: 1, refuted: 1 })
    const liarRel = await row<{ refuted: number }>(
      sql`select refuted from reporter_reliability where user_id = ${liar.id}`,
    )
    expect(liarRel.refuted).toBe(7)
    expect(
      await count('verification_events', `venue_id = '${v.id}' and kind = 'report_resolved'`),
    ).toBe(3)
  })
})

// ---------------------------------------------------------------------------

describe('operator queue page', () => {
  test('lists tasks with venue signals and counts what waits for review', async () => {
    const v = await seedVenue({ zalo: true })
    await t.raw.execute(sql`update venues set demand_weight = 900 where id = ${v.id}`)
    const u = await seedAccount('queue')
    await createReport(t.db, u, v.slug, { kind: 'wrong_phone' }, { now: NOW })
    const page = await getVerifyQueuePage(t.db, op, { limit: 100 })
    const item = page.items.find((i) => i.task.venueId === v.id)!
    expect(item.venue).toMatchObject({
      hasPhone: true,
      hasZalo: true,
      demandWeight: 900,
      phoneUnreachableCount: 0,
    })
    expect(item.openReports).toBe(1)
    expect(item.activeInquiry).toBeNull()
    expect(page.items[0]!.task.venueId).toBe(v.id) // highest priority first
    expect(page.counts.tasksOpen).toBeGreaterThan(0)
    expect(page.counts.reportsPendingReview).toBeGreaterThanOrEqual(1)
    expect(page.counts.claimsUnderReview).toBeGreaterThanOrEqual(0)

    await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    const again = await getVerifyQueuePage(t.db, op, { limit: 100 })
    expect(again.items.find((i) => i.task.venueId === v.id)!.activeInquiry).toMatchObject({
      status: 'sent',
      channel: 'zalo',
      attempt: 1,
    })
  })
})

describe('access rules', () => {
  test('scm_app sees none of the verification tables', async () => {
    for (const table of [
      'venue_inquiries',
      'venue_claims',
      'venue_reports',
      'reporter_reliability',
      'verification_events',
      'verification_evidence',
    ]) {
      expect(
        await failure(
          t.db.transaction(async (tx) => {
            await tx.execute(sql`set local role scm_app`)
            await tx.execute(sql.raw(`select count(*) from ${table}`))
          }),
        ),
      ).toMatch(/permission denied/)
    }
  })

  test('events and evidence are append-only for the writer', async () => {
    for (const stmt of [
      'update verification_events set actor = actor',
      'delete from verification_events',
      'update verification_evidence set created_at = now()',
      'delete from verification_evidence',
    ]) {
      expect(
        await failure(
          withVerificationWriter(t.db, service, async (tx) => {
            await tx.execute(sql.raw(stmt))
          }),
        ),
      ).toMatch(/permission denied/)
    }
  })

  test('the writer reads id, name and account age of users, nothing else', async () => {
    await withVerificationWriter(t.db, service, async (tx) => {
      await tx.execute(sql`select id, name, created_at from users limit 1`)
    })
    expect(
      await failure(
        withVerificationWriter(t.db, service, async (tx) => {
          await tx.execute(sql`select email from users limit 1`)
        }),
      ),
    ).toMatch(/permission denied/)
  })

  test('database constraints back the rules', async () => {
    const v = await seedVenue()
    const u = await seedAccount('constraints')
    expect(
      await failure(
        t.raw.execute(
          sql`insert into venue_claims (id, venue_id, user_id, status, channel, destination) values (gen_random_uuid(), ${v.id}, ${u.id}, 'verified', 'sms', '+84911111111')`,
        ),
      ),
    ).toMatch(/venue_claims_verified_ck/)
    expect(
      await failure(
        t.raw.execute(
          sql`insert into venue_reports (id, venue_id, kind, field, status, weight, account_age_days, reliability) values (gen_random_uuid(), ${v.id}, 'closed', 'price', 'applied', 0.5, 1, 0.5)`,
        ),
      ),
    ).toMatch(/venue_reports_field_ck/)
    expect(
      await failure(
        t.raw.execute(
          sql`insert into verification_events (id, venue_id, kind, actor, occurred_at) values (gen_random_uuid(), ${v.id}, 'claim_requested', 'x', now())`,
        ),
      ),
    ).toMatch(/verification_events_subject_ck/)
    expect(
      await failure(
        t.raw.execute(
          sql`insert into venue_inquiries (id, venue_id, channel, status, created_by) values (gen_random_uuid(), ${v.id}, 'zalo', 'draft', 'x')`,
        ),
      ),
    ).toMatch(/venue_inquiries_template_ck/)
    // One verified owner per venue, even when written around the repository.
    const ins = (id: string) =>
      t.raw
        .execute(sql`insert into venue_claims (id, venue_id, user_id, status, channel, destination, verified_at)
        values (gen_random_uuid(), ${v.id}, ${id}, 'verified', 'sms', '+84911111111', now())`)
    await ins(u.id)
    expect(await failure(ins((await seedAccount('second-owner')).id))).toMatch(
      /venue_claims_one_owner_key/,
    )
  })
})

describe('inquiry list', () => {
  test('filters by status and venue, newest first', async () => {
    const v = await seedVenue()
    const m = fakeMessenger()
    const a = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: false },
      { messenger: m, now: NOW },
    )
    const drafts = await listInquiries(t.db, op, { status: 'draft', limit: 100 })
    expect(drafts.map((d) => d.id)).toContain(a.id)
    expect(drafts.every((d) => d.status === 'draft')).toBe(true)
    expect((await listInquiries(t.db, op, { venueSlug: v.slug }))[0]!.id).toBe(a.id)
    await expect(getInquiry(t.db, op, 'not-a-uuid')).rejects.toMatchObject({ code: 'not_found' })
    expect(CFG.inquiry.maxAttempts).toBe(3)
  })
})

describe('edge cases', () => {
  test('an empty queue page; the default clock', async () => {
    await isolated(async () => {
      const page = await getVerifyQueuePage(t.db, op, {})
      expect(page).toEqual({
        counts: {
          tasksOpen: 0,
          inquiriesAwaitingReply: 0,
          repliesToReview: 0,
          claimsUnderReview: 0,
          reportsPendingReview: 0,
        },
        items: [],
      })
      expect(await listInquiries(t.db, op)).toEqual([])
      // Without `now` the wall clock is used.
      expect(await expireInquiries(t.db, service)).toEqual({
        timedOut: 0,
        retriesScheduled: 0,
        exhausted: 0,
      })
    })
  })

  test('a draft sent through a messenger without its channel is refused', async () => {
    const v = await seedVenue()
    const draft = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: false },
      { messenger: fakeMessenger(), now: NOW },
    )
    await expect(
      sendInquiry(t.db, op, draft.id, {
        messenger: fakeMessenger({ channels: ['sms'] }),
        now: NOW,
      }),
    ).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
    expect((await getInquiry(t.db, op, draft.id)).status).toBe('draft')
  })

  test('explicit answer and call times become the observation time', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    const answeredAt = at(30 * 60_000).toISOString()
    await recordInquiryOutcome(
      t.db,
      op,
      inq.id,
      {
        outcome: 'answered',
        answeredAt,
        answers: [{ field: 'status', value: 'temporarily_closed' }],
      },
      { now: at(H) },
    )
    const o = await row<{ observed_at: Date }>(
      sql`select observed_at from observations where source_ref = ${`venue_inquiry:${inq.id}`} limit 1`,
    )
    expect(new Date(o.observed_at).toISOString()).toBe(answeredAt)

    const w = await seedVenue()
    const calledAt = at(-H).toISOString()
    const call = await logInquiryCall(
      t.db,
      op,
      {
        venueSlug: w.slug,
        outcome: 'answered',
        calledAt,
        answers: [{ field: 'lighting', value: true }],
      },
      { now: NOW },
    )
    const c = await row<{ observed_at: Date }>(
      sql`select observed_at from observations where source_ref = ${`venue_inquiry:${call.id}`} limit 1`,
    )
    expect(new Date(c.observed_at).toISOString()).toBe(calledAt)
  })

  test('two concurrent expiry runs time an inquiry out once', async () => {
    await isolated(async () => {
      const v = await seedVenue()
      const inq = await createInquiry(
        t.db,
        op,
        { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
        { messenger: fakeMessenger(), now: NOW },
      )
      const due = new Date(inq.replyDueAt!)
      const [a, b] = await Promise.all([
        expireInquiries(t.db, service, { now: due }),
        expireInquiries(t.db, service, { now: due }),
      ])
      expect(a.timedOut + b.timedOut).toBe(1)
      expect(
        await count(
          'verification_events',
          `inquiry_id = '${inq.id}' and kind = 'inquiry_timed_out'`,
        ),
      ).toBe(1)
    })
  })

  test('two concurrent jobs on an unclear reply record one interpretation', async () => {
    const v = await seedVenue()
    const inq = await createInquiry(
      t.db,
      op,
      { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_status', send: true },
      { messenger: fakeMessenger(), now: NOW },
    )
    await ingestInquiryReply(t.db, service, {
      channel: 'zalo',
      providerReplyId: `uc-${inq.id}`,
      from: v.phone,
      text: 'hmm',
      receivedAt: at(H).toISOString(),
    })
    const [a, b] = await Promise.all([
      processInquiryReplies(t.db, service, rules, { now: at(H) }),
      processInquiryReplies(t.db, service, rules, { now: at(H) }),
    ])
    expect(a.unclear + b.unclear).toBeGreaterThanOrEqual(1)
    expect(
      await count(
        'verification_events',
        `inquiry_id = '${inq.id}' and kind = 'inquiry_reply_interpreted'`,
      ),
    ).toBe(1)
    expect((await getInquiry(t.db, op, inq.id)).status).toBe('replied')
  })

  test('the dispatcher closes a reopened task past max attempts and counts wrong numbers', async () => {
    await isolated(async () => {
      const v = await seedVenue()
      const m = fakeMessenger()
      for (let i = 0; i < 3; i++) {
        await logInquiryCall(
          t.db,
          op,
          { venueSlug: v.slug, outcome: 'no_reply', answers: [] },
          { now: at(i * H) },
        )
      }
      await t.raw.execute(
        sql`update verification_tasks set status = 'open', claim_expires_at = null where venue_id = ${v.id}`,
      )
      expect(await dispatchInquiries(t.db, service, { messenger: m, now: NOW })).toMatchObject({
        sent: 0,
      })
      expect(await taskOf(v.id)).toMatchObject({ status: 'done', outcome: 'no_answer' })

      const w = await seedVenue()
      await planInquiryTasks(t.db, service, { now: NOW })
      const bad = fakeMessenger({ respond: () => ({ ok: false, reason: 'invalid_recipient' }) })
      const run = await dispatchInquiries(t.db, service, { messenger: bad, now: NOW })
      expect(run.sent).toBe(0)
      expect(run.wrongNumber).toBeGreaterThanOrEqual(1)
      expect((await venueRow(w.id)).phone_unreachable_count).toBe(1)
    })
  })

  test('the planner ranks stale verified venues and breaks ties by id', async () => {
    await isolated(async () => {
      const a = await seedVenue()
      const b = await seedVenue()
      const stale = await seedVenue()
      await t.raw.execute(
        sql`update venues set last_verified_at = ${at(-200 * DAY).toISOString()}::timestamptz, status = 'verified' where id = ${stale.id}`,
      )
      expect(await planInquiryTasks(t.db, service, { now: NOW })).toEqual({ queued: 3 })
      const tasks = await t.raw.execute(
        sql`select venue_id, priority from verification_tasks order by priority desc, venue_id`,
      )
      const prio = Object.fromEntries(
        (tasks.rows as { venue_id: string; priority: number }[]).map((r) => [
          r.venue_id,
          Number(r.priority),
        ]),
      )
      expect(prio[a.id]).toBe(prio[b.id])
      expect(prio[stale.id]).toBeGreaterThan(0)
    })
  })

  test('reports by a verified venue and by deleted users', async () => {
    const v = await seedVenue()
    await t.raw.execute(
      sql`update venues set last_verified_at = ${at(-100 * DAY).toISOString()}::timestamptz where id = ${v.id}`,
    )
    const gone = await seedAccount('gone', 1)
    await t.raw.execute(
      sql`insert into reporter_reliability (user_id, confirmed, refuted) values (${gone.id}, 0, 9)`,
    )
    const held = await createReport(t.db, gone, v.slug, { kind: 'wrong_price' }, { now: NOW })
    expect(held.status).toBe('pending_review')
    const gone2 = await seedAccount('gone2')
    const applied = await createReport(
      t.db,
      gone2,
      v.slug,
      { kind: 'closed', proposed: 'closed' },
      { now: NOW },
    )
    await t.raw.execute(sql`delete from users where id in (${gone.id}, ${gone2.id})`)
    // Dismissing a report whose reporter is gone touches no reliability row.
    expect(
      (await decideReport(t.db, op, held.id, { decision: 'dismiss' }, { now: at(H) }))
        .reporterUserId,
    ).toBeNull()
    // Ground truth still resolves it.
    await logInquiryCall(
      t.db,
      op,
      { venueSlug: v.slug, outcome: 'answered', answers: [{ field: 'status', value: 'open' }] },
      { now: at(2 * H) },
    )
    const r = await row<{ outcome: string; reporter_user_id: string | null }>(
      sql`select outcome, reporter_user_id from venue_reports where id = ${applied.id}`,
    )
    expect(r).toEqual({ outcome: 'refuted', reporter_user_id: null })
    // An unknown account cannot report.
    await expect(
      createReport(
        t.db,
        { kind: 'user', id: '00000000-0000-4000-8000-000000000001' },
        v.slug,
        { kind: 'wrong_phone' },
        { now: NOW },
      ),
    ).rejects.toMatchObject({
      code: 'not_found',
    })
    const dismissed = await listReportReviews(t.db, op, { status: 'dismissed', limit: 100 })
    expect(dismissed.map((d) => d.id)).toContain(held.id)
  })

  test('a report whose correction the truth does not cover stays open', async () => {
    const v = await seedVenue()
    const u = await seedAccount('partial')
    const proposed = {
      pitchType: '11' as const,
      dayType: 'weekend' as const,
      from: '06:00',
      to: '08:00',
      amountVnd: 900_000,
      unit: 'hour' as const,
    }
    const rep = await createReport(t.db, u, v.slug, { kind: 'wrong_price', proposed }, { now: NOW })
    const truth = {
      pitchType: '5',
      dayType: 'weekday',
      from: '17:00',
      to: '22:00',
      amountVnd: 300_000,
      unit: 'hour',
    }
    await logInquiryCall(
      t.db,
      op,
      { venueSlug: v.slug, outcome: 'answered', answers: [{ field: 'price', value: truth }] },
      { now: at(H) },
    )
    const r = await row<{ outcome: string | null }>(
      sql`select outcome from venue_reports where id = ${rep.id}`,
    )
    expect(r.outcome).toBeNull()
  })

  test('unknown claims for operators; claim reviews by status', async () => {
    await expect(
      decideClaim(t.db, op, '00000000-0000-4000-8000-000000000002', {
        decision: 'approve',
        reason: 'other',
      }),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      verifyClaim(
        t.db,
        await seedAccount('nobody'),
        '00000000-0000-4000-8000-000000000003',
        '123456',
        { hasher },
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    const reviews = await listClaimReviews(t.db, op, { status: 'verified', limit: 5 })
    expect(reviews.every((r) => r.status === 'verified')).toBe(true)
  })
})
