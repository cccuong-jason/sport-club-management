import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  InboundReplyResult,
  InquiryList,
  OwnerEditResult,
  Problem,
  VenueClaim,
  VenueClaimList,
  VenueClaimReview,
  VenueClaimReviewList,
  VenueInquiry,
  VenueInquiryDetail,
  VenueReport,
  VenueReportReview,
  VenueReportReviewList,
  VerifyQueuePage,
  buildOpenApiDocument,
  venueVerificationRoutes,
  type VenueCandidate,
} from '@scm/contract'
import {
  fakeMessenger,
  fakeSmsProvider,
  ingestCandidate,
  schema,
  smsOtpSender,
  type Database,
  type FakeMessenger,
  type FakeSmsProvider,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { MIN_TOKEN_LENGTH, internalAuthFromTokens } from '../src/internal-auth'

/*
 * Remote venue verification over HTTP on PGlite (real migrations, grants and RLS).
 * "Bearer user:<id>" is a signed-in user; the internal tokens are operator and service.
 */

const NOW = new Date('2026-12-10T05:00:00Z') // 12:00 in Ho Chi Minh City
const H = 3_600_000
let clock = NOW
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: SERVICE, principal: { kind: 'service', id: 'zalo-webhook' } },
  { token: OPERATOR, principal: { kind: 'operator', id: 'ops' } },
])
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
const SECRET = 'claim-secret-'.padEnd(40, 'z')

let db: Database
let messenger: FakeMessenger
/** Claim codes go by SMS (ADR 0030). */
let sms: FakeSmsProvider
let app: ReturnType<typeof createApp>
let bare: ReturnType<typeof createApp>
let seq = 0

type Who = { op: true } | { service: true } | { user: string } | { token: string } | undefined

function call(
  app_: typeof app,
  method: string,
  path: string,
  who: Who,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const authz: Record<string, string> =
    who === undefined
      ? {}
      : 'op' in who
        ? { authorization: `Bearer ${OPERATOR}` }
        : 'service' in who
          ? { authorization: `Bearer ${SERVICE}` }
          : 'user' in who
            ? { authorization: `Bearer user:${who.user}` }
            : { authorization: `Bearer ${who.token}` }
  return app_.request(path, {
    method,
    headers: {
      ...authz,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}
const api = (
  method: string,
  path: string,
  who: Who,
  body?: unknown,
  headers?: Record<string, string>,
) => call(app, method, path, who, body, headers)
const op: Who = { op: true }
const svc: Who = { service: true }

async function ok<T>(res: Response, schema_: { parse: (v: unknown) => T }): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(200)
  return schema_.parse(JSON.parse(text))
}

async function problem(res: Response, status: number, code: string) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(JSON.parse(text))
  expect(p.code).toBe(code)
  return p
}

type Venue = { slug: string; phone: string }

async function seedVenue(opts: { phone?: boolean } = {}): Promise<Venue> {
  const n = ++seq
  const phone = `+849${String(20_000_000 + n).slice(-8)}`
  const at = new Date(NOW.getTime() - 10 * 24 * H).toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: `node/${700_000 + n}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  const observations: VenueCandidate['observations'] = [
    { ...meta, field: 'name', value: `Api Arena ${n} Kappa${n}` },
    {
      ...meta,
      field: 'location',
      value: { lat: 11 + n * 0.05, lng: 107 + n * 0.05, accuracyM: 10 },
    },
  ]
  // Claim codes go only to a number Google Places lists (ADR 0030, addendum).
  const place = { ...meta, source: 'google_places' as const, sourceRef: `place-${700_000 + n}` }
  if (opts.phone !== false) observations.push({ ...place, field: 'phone', value: phone })
  const r = await ingestCandidate(
    db,
    { kind: 'service', id: 'seed' },
    { source: 'osm', sourceRef: meta.sourceRef, fetchedAt: at, observations },
    { now: new Date(at) },
  )
  return { slug: r.slug!, phone }
}

async function seedUser(name: string, ageDays = 365): Promise<string> {
  const [u] = await db
    .insert(schema.users)
    .values({
      name,
      email: `${name}.${++seq}@example.test`,
      createdAt: new Date(NOW.getTime() - ageDays * 24 * H),
    })
    .returning({ id: schema.users.id })
  return u!.id
}

const lastCode = () => /\b(\d{6})\b/.exec(sms.sent.at(-1)!.text)![1]!

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  messenger = fakeMessenger({ idPrefix: 'api' })
  sms = fakeSmsProvider({ idPrefix: 'api-sms' })
  app = createApp({
    db,
    auth,
    internalAuth,
    messenger,
    otp: smsOtpSender({ provider: sms }),
    claimCodeSecret: SECRET,
    now: () => clock,
  })
  bare = createApp({ db, auth, internalAuth, now: () => clock })
}, 180_000)

afterAll(async () => {
  clock = NOW
})

describe('contract', () => {
  test('every verification route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, { operationId: string }>>
    }
    const ops = new Set(
      Object.values(doc.paths).flatMap((p) => Object.values(p).map((o) => o.operationId)),
    )
    for (const r of Object.values(venueVerificationRoutes)) expect(ops).toContain(r.operationId)
  })
})

describe('auth', () => {
  test('internal routes: 401 without or with an unknown token, 403 with the wrong role', async () => {
    await problem(
      await api('GET', '/internal/venue-verification/queue', undefined),
      401,
      'unauthenticated',
    )
    await problem(
      await api('GET', '/internal/venue-verification/queue', { token: 'x'.repeat(40) }),
      401,
      'unauthenticated',
    )
    await problem(await api('GET', '/internal/venue-verification/queue', svc), 403, 'forbidden')
    await problem(
      await api('GET', '/internal/venue-inquiries', { user: 'u' }),
      401,
      'unauthenticated',
    )
    await problem(await api('POST', '/internal/venue-inquiries/replies', op, {}), 403, 'forbidden')
    for (const path of ['/internal/venue-claims', '/internal/venue-reports']) {
      await problem(await api('GET', path, svc), 403, 'forbidden')
    }
  })

  test('user routes: 401 without a signed-in user', async () => {
    const v = await seedVenue()
    await problem(
      await api('POST', `/v1/venues/${v.slug}/reports`, undefined, { kind: 'wrong_phone' }),
      401,
      'unauthenticated',
    )
    await problem(
      await api('POST', `/v1/venues/${v.slug}/claims`, op, { channel: 'sms' }),
      401,
      'unauthenticated',
    )
    await problem(await api('GET', '/v1/me/venue-claims', undefined), 401, 'unauthenticated')
    const id = '00000000-0000-4000-8000-000000000000'
    await problem(
      await api('POST', `/v1/venue-claims/${id}/verify`, undefined, { code: '123456' }),
      401,
      'unauthenticated',
    )
    await problem(
      await api('POST', `/v1/venue-claims/${id}/withdraw`, undefined),
      401,
      'unauthenticated',
    )
    await problem(
      await api('POST', `/v1/venue-claims/${id}/edits`, undefined, { answers: [] }),
      401,
      'unauthenticated',
    )
  })
})

describe('inquiries', () => {
  test('create (send), get, list, reply webhook, interpret by an operator outcome', async () => {
    const v = await seedVenue()
    const inq = await ok(
      await api('POST', '/internal/venue-inquiries', op, { venueSlug: v.slug, channel: 'zalo' }),
      VenueInquiry,
    )
    expect(inq).toMatchObject({
      status: 'sent',
      templateId: 'venue_confirm_details',
      recipient: v.phone,
      createdBy: 'operator:ops',
    })
    expect(messenger.outbox.at(-1)).toMatchObject({ to: v.phone, trackingId: inq.id })

    const list = await ok(
      await api('GET', `/internal/venue-inquiries?venueSlug=${v.slug}&status=sent`, op),
      InquiryList,
    )
    expect(list.items.map((i) => i.id)).toEqual([inq.id])

    const reply = {
      channel: 'zalo',
      providerReplyId: `api-r-${inq.id}`,
      from: v.phone,
      text: 'gia 400k',
      receivedAt: new Date(NOW.getTime() + H).toISOString(),
    }
    expect(
      await ok(
        await api('POST', '/internal/venue-inquiries/replies', svc, reply),
        InboundReplyResult,
      ),
    ).toEqual({ status: 'recorded', inquiryId: inq.id })
    expect(
      await ok(
        await api('POST', '/internal/venue-inquiries/replies', svc, reply),
        InboundReplyResult,
      ),
    ).toEqual({ status: 'duplicate', inquiryId: inq.id })
    expect(
      await ok(
        await api('POST', '/internal/venue-inquiries/replies', svc, {
          ...reply,
          providerReplyId: 'stranger',
          from: '+84987650000',
        }),
        InboundReplyResult,
      ),
    ).toEqual({ status: 'unmatched', inquiryId: null })

    const answered = await ok(
      await api('POST', `/internal/venue-inquiries/${inq.id}/outcome`, op, {
        outcome: 'answered',
        answers: [{ field: 'status', value: 'open' }],
      }),
      VenueInquiry,
    )
    expect(answered.status).toBe('closed_confirmed')
    const detail = await ok(
      await api('GET', `/internal/venue-inquiries/${inq.id}`, op),
      VenueInquiryDetail,
    )
    expect(detail.events.map((e) => e.kind)).toContain('inquiry_reply_received')
    expect(detail.evidence.map((e) => e.field).sort()).toEqual(['status', 'zalo'])
    await problem(
      await api('POST', `/internal/venue-inquiries/${inq.id}/outcome`, op, {
        outcome: 'wrong_number',
        answers: [],
      }),
      409,
      'inquiry_invalid_transition',
    )
  })

  test('draft then send; sending twice is refused', async () => {
    const v = await seedVenue()
    const draft = await ok(
      await api('POST', '/internal/venue-inquiries', op, {
        venueSlug: v.slug,
        channel: 'sms',
        templateId: 'venue_confirm_status',
        send: false,
      }),
      VenueInquiry,
    )
    expect(draft.status).toBe('draft')
    expect(
      (await ok(await api('POST', `/internal/venue-inquiries/${draft.id}/send`, op), VenueInquiry))
        .status,
    ).toBe('sent')
    await problem(
      await api('POST', `/internal/venue-inquiries/${draft.id}/send`, op),
      409,
      'inquiry_invalid_transition',
    )
  })

  test('refusals: active inquiry, no contact, unknown venue or inquiry, validation', async () => {
    const v = await seedVenue()
    await ok(
      await api('POST', '/internal/venue-inquiries', op, { venueSlug: v.slug, channel: 'zalo' }),
      VenueInquiry,
    )
    await problem(
      await api('POST', '/internal/venue-inquiries', op, { venueSlug: v.slug, channel: 'sms' }),
      409,
      'inquiry_active_exists',
    )
    const nophone = await seedVenue({ phone: false })
    await problem(
      await api('POST', '/internal/venue-inquiries', op, {
        venueSlug: nophone.slug,
        channel: 'zalo',
      }),
      409,
      'no_contact_for_channel',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries', op, {
        venueSlug: 'no-such-venue',
        channel: 'zalo',
      }),
      404,
      'not_found',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries', op, { venueSlug: v.slug, channel: 'fax' }),
      400,
      'validation_failed',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries', op, 'not json'),
      400,
      'bad_request',
    )
    const missing = '00000000-0000-4000-8000-000000000000'
    await problem(await api('GET', `/internal/venue-inquiries/${missing}`, op), 404, 'not_found')
    await problem(
      await api('GET', '/internal/venue-inquiries/not-a-uuid', op),
      400,
      'validation_failed',
    )
    await problem(
      await api('POST', `/internal/venue-inquiries/${missing}/send`, op),
      404,
      'not_found',
    )
    await problem(
      await api('POST', `/internal/venue-inquiries/${missing}/outcome`, op, {
        outcome: 'no_reply',
        answers: [],
      }),
      404,
      'not_found',
    )
    await problem(
      await api('POST', `/internal/venue-inquiries/${missing}/outcome`, op, {
        outcome: 'answered',
        answers: [],
      }),
      400,
      'validation_failed',
    )
    await problem(
      await api('GET', '/internal/venue-inquiries?status=lost', op),
      400,
      'validation_failed',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries/replies', svc, { channel: 'zalo' }),
      400,
      'validation_failed',
    )
  })

  test('the messenger: not configured, then failing', async () => {
    const v = await seedVenue()
    await problem(
      await call(bare, 'POST', '/internal/venue-inquiries', op, {
        venueSlug: v.slug,
        channel: 'zalo',
      }),
      503,
      'messenger_not_configured',
    )
    messenger.respond = () => ({ ok: false, reason: 'unavailable' })
    try {
      await problem(
        await api('POST', '/internal/venue-inquiries', op, { venueSlug: v.slug, channel: 'zalo' }),
        503,
        'messenger_unavailable',
      )
    } finally {
      let n = 1000
      messenger.respond = () => ({ ok: true, providerMessageId: `api-later-${++n}` })
    }
  })

  test('manual call log: answered, and refused without a phone', async () => {
    const v = await seedVenue()
    const call_ = await ok(
      await api('POST', '/internal/venue-inquiries/calls', op, {
        venueSlug: v.slug,
        outcome: 'answered',
        answers: [{ field: 'status', value: 'open' }],
      }),
      VenueInquiry,
    )
    expect(call_).toMatchObject({ channel: 'phone_call_log', status: 'closed_confirmed' })
    const nophone = await seedVenue({ phone: false })
    await problem(
      await api('POST', '/internal/venue-inquiries/calls', op, {
        venueSlug: nophone.slug,
        outcome: 'no_reply',
        answers: [],
      }),
      409,
      'no_contact_for_channel',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries/calls', op, {
        venueSlug: 'no-such-venue',
        outcome: 'no_reply',
        answers: [],
      }),
      404,
      'not_found',
    )
    await problem(
      await api('POST', '/internal/venue-inquiries/calls', op, {
        venueSlug: v.slug,
        outcome: 'no_reply',
        answers: [{ field: 'status', value: 'open' }],
      }),
      400,
      'validation_failed',
    )
  })

  test('queue page', async () => {
    const page = await ok(
      await api('GET', '/internal/venue-verification/queue?limit=10', op),
      VerifyQueuePage,
    )
    expect(page.items.length).toBeLessThanOrEqual(10)
    expect(page.counts.inquiriesAwaitingReply).toBeGreaterThanOrEqual(1)
    await problem(
      await api('GET', '/internal/venue-verification/queue?limit=0', op),
      400,
      'validation_failed',
    )
  })
})

describe('claims', () => {
  test('request, list, verify, owner edit, withdraw', async () => {
    const v = await seedVenue()
    const owner = await seedUser('owner')
    const claim = await ok(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: owner }, { channel: 'sms' }),
      VenueClaim,
    )
    expect(claim).toMatchObject({ status: 'pending_code', channel: 'sms', attemptsLeft: 5 })
    expect(JSON.stringify(claim)).not.toContain(v.phone)
    const mine = await ok(await api('GET', '/v1/me/venue-claims', { user: owner }), VenueClaimList)
    expect(mine.items.map((c) => c.id)).toEqual([claim.id])

    await problem(
      await api(
        'POST',
        `/v1/venue-claims/${claim.id}/edits`,
        { user: owner },
        { answers: [{ field: 'lighting', value: true }] },
      ),
      409,
      'claim_not_verified',
    )
    const verified = await ok(
      await api(
        'POST',
        `/v1/venue-claims/${claim.id}/verify`,
        { user: owner },
        { code: lastCode() },
      ),
      VenueClaim,
    )
    expect(verified.status).toBe('verified')
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: owner }, { code: '000000' }),
      409,
      'claim_not_pending',
    )
    await problem(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: owner }, { channel: 'sms' }),
      409,
      'claim_active_exists',
    )

    const edit = await ok(
      await api(
        'POST',
        `/v1/venue-claims/${claim.id}/edits`,
        { user: owner },
        { answers: [{ field: 'lighting', value: true }] },
      ),
      OwnerEditResult,
    )
    expect(edit).toEqual({ insertedObservations: 1 })
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/edits`, { user: owner }, { answers: [] }),
      400,
      'validation_failed',
    )

    expect(
      (
        await ok(
          await api('POST', `/v1/venue-claims/${claim.id}/withdraw`, { user: owner }),
          VenueClaim,
        )
      ).status,
    ).toBe('revoked')
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/withdraw`, { user: owner }),
      409,
      'claim_not_revocable',
    )
  })

  test("wrong codes, attempts, expiry; another user's claim is not found", async () => {
    const v = await seedVenue()
    const u = await seedUser('guess')
    const other = await seedUser('other')
    const claim = await ok(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'sms' }),
      VenueClaim,
    )
    const right = lastCode()
    const wrong = right === '111111' ? '222222' : '111111'
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: other }, { code: right }),
      404,
      'not_found',
    )
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/withdraw`, { user: other }),
      404,
      'not_found',
    )
    await problem(
      await api(
        'POST',
        `/v1/venue-claims/${claim.id}/edits`,
        { user: other },
        { answers: [{ field: 'lighting', value: true }] },
      ),
      404,
      'not_found',
    )
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: u }, { code: '12ab56' }),
      400,
      'validation_failed',
    )
    for (let i = 0; i < 5; i++) {
      await problem(
        await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: u }, { code: wrong }),
        403,
        'claim_code_invalid',
      )
    }
    await problem(
      await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: u }, { code: right }),
      409,
      'claim_attempts_exhausted',
    )

    const again = await ok(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'sms' }),
      VenueClaim,
    )
    clock = new Date(new Date(again.codeExpiresAt!).getTime())
    try {
      await problem(
        await api('POST', `/v1/venue-claims/${claim.id}/verify`, { user: u }, { code: lastCode() }),
        409,
        'claim_code_expired',
      )
    } finally {
      clock = NOW
    }
  })

  test('conflicting claims go to review; operator decides and revokes', async () => {
    const v = await seedVenue()
    const a = await seedUser('first')
    const b = await seedUser('second')
    const ca = await ok(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: a }, { channel: 'sms' }),
      VenueClaim,
    )
    await ok(
      await api('POST', `/v1/venue-claims/${ca.id}/verify`, { user: a }, { code: lastCode() }),
      VenueClaim,
    )
    const cb = await ok(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: b }, { channel: 'sms' }),
      VenueClaim,
    )
    expect(
      (
        await ok(
          await api('POST', `/v1/venue-claims/${cb.id}/verify`, { user: b }, { code: lastCode() }),
          VenueClaim,
        )
      ).status,
    ).toBe('under_review')

    const reviews = await ok(await api('GET', '/internal/venue-claims', op), VenueClaimReviewList)
    const review = reviews.items.find((r) => r.id === cb.id)!
    expect(review.competing.map((c) => c.id)).toEqual([ca.id])
    expect(JSON.stringify(review)).not.toContain('@example.test')

    const rejected = await ok(
      await api('POST', `/internal/venue-claims/${cb.id}/decision`, op, {
        decision: 'reject',
        reason: 'insufficient_evidence',
      }),
      VenueClaimReview,
    )
    expect(rejected.status).toBe('rejected')
    await problem(
      await api('POST', `/internal/venue-claims/${cb.id}/decision`, op, {
        decision: 'approve',
        reason: 'other',
      }),
      409,
      'claim_not_reviewable',
    )
    await problem(
      await api('POST', `/internal/venue-claims/${cb.id}/decision`, op, { decision: 'maybe' }),
      400,
      'validation_failed',
    )
    const missing = '00000000-0000-4000-8000-000000000000'
    await problem(
      await api('POST', `/internal/venue-claims/${missing}/decision`, op, {
        decision: 'approve',
        reason: 'other',
      }),
      404,
      'not_found',
    )

    expect(
      (
        await ok(
          await api('POST', `/internal/venue-claims/${ca.id}/revoke`, op, { reason: 'fraud' }),
          VenueClaimReview,
        )
      ).status,
    ).toBe('revoked')
    await problem(
      await api('POST', `/internal/venue-claims/${ca.id}/revoke`, op, { reason: 'fraud' }),
      409,
      'claim_not_revocable',
    )
    await problem(
      await api('POST', `/internal/venue-claims/${missing}/revoke`, op, { reason: 'fraud' }),
      404,
      'not_found',
    )
    const revoked = await ok(
      await api('GET', '/internal/venue-claims?status=revoked', op),
      VenueClaimReviewList,
    )
    expect(revoked.items.map((r) => r.id)).toContain(ca.id)
  })

  test('refusals: rate limit, no contact, unknown venue, not configured, provider failing', async () => {
    const v = await seedVenue()
    const u = await seedUser('limit')
    for (let i = 0; i < 3; i++)
      await ok(
        await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'sms' }),
        VenueClaim,
      )
    await problem(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'sms' }),
      429,
      'claim_rate_limited',
    )
    const nophone = await seedVenue({ phone: false })
    await problem(
      await api('POST', `/v1/venues/${nophone.slug}/claims`, { user: u }, { channel: 'sms' }),
      409,
      'no_contact_for_channel',
    )
    await problem(
      await api('POST', '/v1/venues/no-such-venue/claims', { user: u }, { channel: 'sms' }),
      404,
      'not_found',
    )
    // Zalo is no longer a channel for claim codes.
    await problem(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'zalo' }),
      400,
      'validation_failed',
    )
    await problem(
      await api('POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'pigeon' }),
      400,
      'validation_failed',
    )
    await problem(
      await call(bare, 'POST', `/v1/venues/${v.slug}/claims`, { user: u }, { channel: 'sms' }),
      503,
      'claims_not_configured',
    )
    const w = await seedVenue()
    sms.respond({ ok: false, failure: 'unavailable', providerCode: 'http_503' })
    await problem(
      await api('POST', `/v1/venues/${w.slug}/claims`, { user: u }, { channel: 'sms' }),
      503,
      'messenger_unavailable',
    )
    // No SMS provider: claim codes answer 503 before anything is stored.
    const noSms = createApp({ db, auth, internalAuth, claimCodeSecret: SECRET, now: () => clock })
    await problem(
      await call(noSms, 'POST', `/v1/venues/${w.slug}/claims`, { user: u }, {}),
      503,
      'messenger_not_configured',
    )
  })
})

describe('reports', () => {
  test('create, replay by Idempotency-Key, duplicate, rate limit', async () => {
    const v = await seedVenue()
    const u = await seedUser('reporter')
    const key = { 'idempotency-key': 'report-key-0001' }
    const first = await ok(
      await api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'closed' }, key),
      VenueReport,
    )
    expect(first).toMatchObject({ kind: 'closed', status: 'applied', venueSlug: v.slug })
    const replay = await ok(
      await api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'closed' }, key),
      VenueReport,
    )
    expect(replay.id).toBe(first.id)
    await problem(
      await api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'closed' }),
      409,
      'report_duplicate',
    )
    await problem(
      await api(
        'POST',
        `/v1/venues/${v.slug}/reports`,
        { user: u },
        { kind: 'closed' },
        { 'idempotency-key': 'short' },
      ),
      400,
      'validation_failed',
    )
    await problem(
      await api(
        'POST',
        `/v1/venues/${v.slug}/reports`,
        { user: u },
        { kind: 'wrong_price', photoUrl: 'http://x.example/p.jpg' },
      ),
      400,
      'validation_failed',
    )
    await problem(
      await api('POST', '/v1/venues/no-such-venue/reports', { user: u }, { kind: 'wrong_phone' }),
      404,
      'not_found',
    )

    const spammer = await seedUser('spammer')
    for (let i = 0; i < 10; i++) {
      const s = await seedVenue()
      await ok(
        await api(
          'POST',
          `/v1/venues/${s.slug}/reports`,
          { user: spammer },
          { kind: 'wrong_phone', proposed: '+84911000111' },
        ),
        VenueReport,
      )
    }
    await problem(
      await api('POST', `/v1/venues/${v.slug}/reports`, { user: spammer }, { kind: 'wrong_phone' }),
      429,
      'report_rate_limited',
    )
  })

  test('two simultaneous requests with one Idempotency-Key create one report', async () => {
    const v = await seedVenue()
    const u = await seedUser('twice')
    const key = { 'idempotency-key': 'report-key-race' }
    const [a, b] = await Promise.all([
      api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'wrong_price' }, key),
      api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'wrong_price' }, key),
    ])
    const ra = await ok(a, VenueReport)
    const rb = await ok(b, VenueReport)
    expect(ra.id).toBe(rb.id)
  })

  test('held reports: list, apply, dismiss', async () => {
    const v = await seedVenue()
    const ids: string[] = []
    for (let i = 0; i < 4; i++) {
      const u = await seedUser(`fresh${i}`, 1)
      ids.push(
        (
          await ok(
            await api('POST', `/v1/venues/${v.slug}/reports`, { user: u }, { kind: 'closed' }),
            VenueReport,
          )
        ).id,
      )
    }
    const held = await ok(await api('GET', '/internal/venue-reports', op), VenueReportReviewList)
    const mine = held.items.filter((r) => ids.includes(r.id))
    expect(mine.map((r) => r.holdReason)).toEqual(['burst', 'burst'])
    const applied = await ok(
      await api('POST', `/internal/venue-reports/${mine[0]!.id}/decision`, op, {
        decision: 'apply',
      }),
      VenueReportReview,
    )
    expect(applied.status).toBe('applied')
    const dismissed = await ok(
      await api('POST', `/internal/venue-reports/${mine[1]!.id}/decision`, op, {
        decision: 'dismiss',
      }),
      VenueReportReview,
    )
    expect(dismissed).toMatchObject({ status: 'dismissed', outcome: 'refuted' })
    await problem(
      await api('POST', `/internal/venue-reports/${mine[1]!.id}/decision`, op, {
        decision: 'apply',
      }),
      409,
      'report_not_reviewable',
    )
    await problem(
      await api(
        'POST',
        '/internal/venue-reports/00000000-0000-4000-8000-000000000000/decision',
        op,
        { decision: 'apply' },
      ),
      404,
      'not_found',
    )
    await problem(
      await api('POST', `/internal/venue-reports/${mine[1]!.id}/decision`, op, {}),
      400,
      'validation_failed',
    )
    await problem(
      await api('GET', '/internal/venue-reports?status=lost', op),
      400,
      'validation_failed',
    )
  })
})
