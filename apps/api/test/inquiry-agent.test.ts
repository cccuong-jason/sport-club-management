import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  AgentConversation,
  AgentConversationDetail,
  AgentConversationList,
  AgentOutboxItem,
  AgentSettings,
  Problem,
  buildOpenApiDocument,
  inquiryAgentRoutes,
  type VenueCandidate,
} from '@scm/contract'
import {
  agentContactDirectory,
  fakeZaloTransport,
  ingestCandidate,
  planInquiryTasks,
  processAgentTurns,
  recordAgentInboundMessage,
  rulesAgentReader,
  sendDueAgentMessages,
  startAgentConversations,
  zaloPersonalMessenger,
  type Database,
  type FakeZaloTransport,
  type VenueActor,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { MIN_TOKEN_LENGTH, internalAuthFromTokens } from '../src/internal-auth'

/*
 * Inquiry agent owner controls over HTTP on PGlite (real migrations, grants and RLS): every
 * route, its validation, auth and domain problem codes (ADR 0032).
 */

const NOW = new Date('2026-12-10T03:00:00Z') // 10:00 in Ho Chi Minh City
const MIN = 60_000
const DAY = 86_400_000
let clock = NOW
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: SERVICE, principal: { kind: 'service', id: 'svc' } },
  { token: OPERATOR, principal: { kind: 'operator', id: 'ops' } },
])
const WORKER: VenueActor = { kind: 'service', id: 'inquiry-agent' }
const UNKNOWN = '01900000-0000-7000-8000-000000000000'

let db: Database
let app: ReturnType<typeof createApp>
let transport: FakeZaloTransport
let seq = 0

type Who = 'op' | 'svc' | 'none'
function api(method: string, path: string, who: Who = 'op', body?: unknown) {
  const authz: Record<string, string> =
    who === 'op'
      ? { authorization: `Bearer ${OPERATOR}` }
      : who === 'svc'
        ? { authorization: `Bearer ${SERVICE}` }
        : {}
  return app.request(path, {
    method,
    headers: { ...authz, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function ok<T>(res: Response, schema: { parse: (v: unknown) => T }): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(200)
  return schema.parse(JSON.parse(text))
}

async function problem(res: Response, status: number, code: string) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(JSON.parse(text)).code).toBe(code)
}

const messenger = () =>
  zaloPersonalMessenger({
    transport,
    contacts: agentContactDirectory(db, WORKER),
    sleep: async () => {},
  })

/** A venue on Zalo with an open conversation and its opener draft. */
async function conversationFor(): Promise<{
  id: string
  draftId: string
  phone: string
  uid: string
}> {
  const n = ++seq
  const phone = `+849${String(30_000_000 + n).slice(-8)}`
  const at = new Date(NOW.getTime() - 30 * DAY).toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: `node/${800_000 + n}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  const observations: VenueCandidate['observations'] = [
    { ...meta, field: 'name', value: `Agent Api Arena ${n} Lambda${n}` },
    {
      ...meta,
      field: 'location',
      value: { lat: 12 + n * 0.05, lng: 108 + n * 0.05, accuracyM: 10 },
    },
    { ...meta, field: 'phone', value: phone },
  ]
  await ingestCandidate(
    db,
    { kind: 'service', id: 'seed' },
    { source: 'osm', sourceRef: meta.sourceRef, fetchedAt: at, observations },
    { now: new Date(at) },
  )
  const uid = `uid-${n}`
  transport.accounts.set(phone, uid)
  await planInquiryTasks(db, WORKER, { now: clock })
  const started = await startAgentConversations(db, WORKER, { now: clock, limit: 1 })
  expect(started.started).toBe(1)
  const list = await ok(
    await api('GET', '/internal/inquiry-agent/conversations?pendingApproval=true'),
    AgentConversationList,
  )
  const c = list.items.find((i) => i.contactPhone === phone)!
  return { id: c.id, draftId: c.pendingMessage!.id, phone, uid }
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  transport = fakeZaloTransport({ idPrefix: 'api' })
  app = createApp({ db, internalAuth, now: () => clock })
}, 180_000)

afterAll(() => {
  clock = NOW
})

const ROUTE_PATHS: [string, string, unknown?][] = Object.values(inquiryAgentRoutes).map((r) => [
  r.method.toUpperCase(),
  r.path.replace('{conversationId}', UNKNOWN).replace('{draftId}', UNKNOWN),
  r.method === 'get' ? undefined : {},
])

describe('contract and auth', () => {
  test('every route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, { operationId: string }>>
    }
    const ops = new Set(
      Object.values(doc.paths).flatMap((p) => Object.values(p).map((o) => o.operationId)),
    )
    for (const r of Object.values(inquiryAgentRoutes)) expect(ops).toContain(r.operationId)
    expect(Object.keys(inquiryAgentRoutes)).toHaveLength(12)
  })

  test.each(ROUTE_PATHS)(
    '%s %s: 401 without a token, 403 for the service role',
    async (m, p, b) => {
      await problem(await api(m, p, 'none', b), 401, 'unauthenticated')
      await problem(await api(m, p, 'svc', b), 403, 'forbidden')
    },
  )

  test('without a database every route answers 500', async () => {
    const bare = createApp({ internalAuth, now: () => clock })
    const res = await bare.request('/internal/inquiry-agent/settings', {
      headers: { authorization: `Bearer ${OPERATOR}` },
    })
    expect(res.status).toBe(500)
    // No internal tokens configured: closed for everyone.
    const closed = createApp({ db, now: () => clock })
    const r2 = await closed.request('/internal/inquiry-agent/settings', {
      headers: { authorization: `Bearer ${OPERATOR}` },
    })
    expect(r2.status).toBe(401)
  })
})

describe('settings', () => {
  test('defaults, mode switch, warm-up start, validation', async () => {
    const s = await ok(await api('GET', '/internal/inquiry-agent/settings'), AgentSettings)
    expect(s).toMatchObject({ mode: 'draft_only', paused: false, killSwitch: false })
    expect(s.usage.warmupDay).toBe(0)
    const auto = await ok(
      await api('PATCH', '/internal/inquiry-agent/settings', 'op', { mode: 'auto' }),
      AgentSettings,
    )
    expect(auto.mode).toBe('auto')
    const back = await ok(
      await api('PATCH', '/internal/inquiry-agent/settings', 'op', {
        mode: 'draft_only',
        accountStartedAt: new Date(NOW.getTime() - 5 * DAY).toISOString(),
      }),
      AgentSettings,
    )
    expect(back.mode).toBe('draft_only')
    expect(back.usage.warmupDay).toBe(5)
    await problem(
      await api('PATCH', '/internal/inquiry-agent/settings', 'op', {}),
      400,
      'validation_failed',
    )
    await problem(
      await api('PATCH', '/internal/inquiry-agent/settings', 'op', { mode: 'yolo' }),
      400,
      'validation_failed',
    )
    await problem(
      await api('PATCH', '/internal/inquiry-agent/settings', 'op', 'not json'),
      400,
      'bad_request',
    )
  })

  test('the kill switch the deployment sets is shown', async () => {
    const killed = createApp({ db, internalAuth, killSwitch: true, now: () => clock })
    const res = await killed.request('/internal/inquiry-agent/settings', {
      headers: { authorization: `Bearer ${OPERATOR}` },
    })
    expect((await ok(res, AgentSettings)).killSwitch).toBe(true)
  })

  test('pause all and resume, both idempotent', async () => {
    const p = await ok(await api('POST', '/internal/inquiry-agent/pause'), AgentSettings)
    expect(p).toMatchObject({ paused: true, pauseReason: 'owner' })
    expect(
      await ok(await api('POST', '/internal/inquiry-agent/pause'), AgentSettings),
    ).toMatchObject({ paused: true })
    const r = await ok(await api('POST', '/internal/inquiry-agent/resume'), AgentSettings)
    expect(r).toMatchObject({ paused: false, pauseReason: null })
    expect(
      await ok(await api('POST', '/internal/inquiry-agent/resume'), AgentSettings),
    ).toMatchObject({ paused: false })
  })
})

describe('conversations and drafts', () => {
  test('list filters, detail, unknown and malformed ids, bad queries', async () => {
    const c = await conversationFor()
    const all = await ok(
      await api('GET', '/internal/inquiry-agent/conversations'),
      AgentConversationList,
    )
    expect(all.items.some((i) => i.id === c.id)).toBe(true)
    const active = await ok(
      await api('GET', '/internal/inquiry-agent/conversations?status=active&limit=5'),
      AgentConversationList,
    )
    expect(active.items.every((i) => i.status === 'active')).toBe(true)
    const done = await ok(
      await api('GET', '/internal/inquiry-agent/conversations?status=completed'),
      AgentConversationList,
    )
    expect(done.items).toEqual([])
    const noPending = await ok(
      await api('GET', '/internal/inquiry-agent/conversations?pendingApproval=false'),
      AgentConversationList,
    )
    expect(noPending.items.some((i) => i.id === c.id)).toBe(false)
    await problem(
      await api('GET', '/internal/inquiry-agent/conversations?limit=0'),
      400,
      'validation_failed',
    )
    await problem(
      await api('GET', '/internal/inquiry-agent/conversations?status=nope'),
      400,
      'validation_failed',
    )

    const detail = await ok(
      await api('GET', `/internal/inquiry-agent/conversations/${c.id}`),
      AgentConversationDetail,
    )
    expect(detail.transcript.map((e) => e.kind)).toEqual(['conversation_started', 'draft_created'])
    expect(detail.facts).toEqual([])
    await problem(
      await api('GET', `/internal/inquiry-agent/conversations/${UNKNOWN}`),
      404,
      'not_found',
    )
    await problem(
      await api('GET', '/internal/inquiry-agent/conversations/not-a-uuid'),
      400,
      'validation_failed',
    )
  })

  test('approve with an edit, then the same draft again: 409 agent_draft_not_pending', async () => {
    const c = await conversationFor()
    await problem(
      await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/approve`, 'op', { text: '' }),
      400,
      'validation_failed',
    )
    const item = await ok(
      await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/approve`, 'op', {
        text: 'Edited opener text.',
      }),
      AgentOutboxItem,
    )
    expect(item).toMatchObject({ status: 'approved', text: 'Edited opener text.' })
    expect(item.edited).toBe(true)
    const kinds = (
      await ok(
        await api('GET', `/internal/inquiry-agent/conversations/${c.id}`),
        AgentConversationDetail,
      )
    ).transcript.map((e) => e.kind)
    expect(kinds).toContain('draft_edited')
    await problem(
      await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/approve`, 'op', {}),
      409,
      'agent_draft_not_pending',
    )
    await problem(
      await api('POST', `/internal/inquiry-agent/drafts/${UNKNOWN}/approve`, 'op', {}),
      404,
      'not_found',
    )
    // The worker sends it once due.
    clock = new Date(NOW.getTime() + 30 * MIN)
    expect(await sendDueAgentMessages(db, WORKER, messenger(), { now: clock })).toMatchObject({
      sent: 1,
    })
    expect(transport.sent.at(-1)!.text).toBe('Edited opener text.')
    clock = NOW
  })

  test('owner message, take over, resume, close; a closed conversation refuses', async () => {
    const c = await conversationFor()
    await problem(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/messages`, 'op', {
        text: '   ',
      }),
      400,
      'validation_failed',
    )
    const own = await ok(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/messages`, 'op', {
        text: 'Owner speaking, thank you.',
      }),
      AgentOutboxItem,
    )
    expect(own).toMatchObject({ author: 'owner', status: 'approved', purpose: 'owner' })
    // The owner's message replaced the opener draft and took the conversation over.
    const detail = await ok(
      await api('GET', `/internal/inquiry-agent/conversations/${c.id}`),
      AgentConversationDetail,
    )
    expect(detail.controller).toBe('owner')
    const taken = await ok(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/takeover`),
      AgentConversation,
    )
    expect(taken.controller).toBe('owner')
    const resumed = await ok(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/resume`),
      AgentConversation,
    )
    expect(resumed.controller).toBe('agent')

    const closed = await ok(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/close`),
      AgentConversation,
    )
    expect(closed).toMatchObject({ status: 'closed', inquiryStatus: 'cancelled' })
    for (const action of ['takeover', 'resume', 'close']) {
      await problem(
        await api('POST', `/internal/inquiry-agent/conversations/${c.id}/${action}`),
        409,
        'agent_conversation_not_open',
      )
    }
    // The thread with the venue stays: the owner may still write (caps and hours apply).
    const later = await ok(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/messages`, 'op', {
        text: 'hello?',
      }),
      AgentOutboxItem,
    )
    expect(later).toMatchObject({ author: 'owner', status: 'approved' })
    for (const action of ['takeover', 'resume', 'close']) {
      await problem(
        await api('POST', `/internal/inquiry-agent/conversations/${UNKNOWN}/${action}`),
        404,
        'not_found',
      )
    }
  })

  test('discarding the first message before anything was sent closes the conversation', async () => {
    const c = await conversationFor()
    const discarded = await ok(
      await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/discard`),
      AgentOutboxItem,
    )
    expect(discarded.status).toBe('discarded')
    await problem(
      await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/discard`),
      409,
      'agent_draft_not_pending',
    )
    await problem(
      await api('POST', `/internal/inquiry-agent/drafts/${UNKNOWN}/discard`),
      404,
      'not_found',
    )
    const detail = await ok(
      await api('GET', `/internal/inquiry-agent/conversations/${c.id}`),
      AgentConversationDetail,
    )
    expect(detail).toMatchObject({ status: 'closed', inquiryStatus: 'cancelled' })
  })

  test('a venue that opted out: owner messages are refused with venue_do_not_contact', async () => {
    const c = await conversationFor()
    await api('POST', `/internal/inquiry-agent/drafts/${c.draftId}/approve`, 'op', {})
    clock = new Date(NOW.getTime() + 2 * 60 * MIN)
    // Earlier tests left an owner message queued; new contacts are spaced (10 min + jitter).
    await sendDueAgentMessages(db, WORKER, messenger(), { now: clock })
    clock = new Date(clock.getTime() + 30 * MIN)
    await sendDueAgentMessages(db, WORKER, messenger(), { now: clock })
    expect(transport.sent.some((m) => m.providerUserId === c.uid)).toBe(true)
    await recordAgentInboundMessage(
      db,
      WORKER,
      {
        transport: 'zalo_personal',
        providerMessageId: `stop-${c.id}`,
        providerUserId: c.uid,
        fromSelf: false,
        text: 'stop',
        occurredAt: clock.toISOString(),
      },
      { now: clock },
    )
    await processAgentTurns(db, WORKER, rulesAgentReader(), { now: clock })
    const detail = await ok(
      await api('GET', `/internal/inquiry-agent/conversations/${c.id}`),
      AgentConversationDetail,
    )
    expect(detail.status).toBe('opted_out')
    // The acknowledgement is the one message still allowed; the owner cannot add another.
    expect(detail.pendingMessage?.purpose).toBe('opt_out_ack')
    await problem(
      await api('POST', `/internal/inquiry-agent/conversations/${c.id}/messages`, 'op', {
        text: 'Sorry!',
      }),
      409,
      'venue_do_not_contact',
    )
    clock = NOW
  })
})
