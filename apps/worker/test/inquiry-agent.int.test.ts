import { afterEach, describe, expect, test } from 'vitest'
import {
  approveAgentDraft,
  fakeMessenger,
  getAgentConversation,
  getAgentSettings,
  ingestCandidate,
  listAgentConversations,
  planInquiryTasks,
  VerificationError,
} from '@scm/core'
import type { ConversationReader, FetchLike } from '@scm/crawler'
import { loadEnv } from '../src/env'
import { AGENT_ACTOR, agentReader, inquiryAgent } from '../src/inquiry-agent'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'
import { runVerificationTick, VERIFICATION_ACTOR } from '../src/verification'
import { fakeZcaSession } from './zca-fake'

/*
 * The inquiry agent on PGlite with a recorded-shape zca-js session: runtime wiring, then a
 * whole conversation (start, approve, send, reply, read, follow-up), a lost session and the
 * kill switch. Proves the ADR 0028 tick never sends through the personal account.
 */

const NOON = new Date('2026-12-10T05:00:00Z') // 12:00 in Ho Chi Minh City
const MIN = 60_000
const DAY = 86_400_000
const OPERATOR = { kind: 'user' as const, id: 'operator-1' }
const CREDS = {
  ZALO_PERSONAL_IMEI: 'imei-not-real-000000',
  ZALO_PERSONAL_COOKIE: JSON.stringify([{ name: 'k', value: 'v-not-real' }]),
  ZALO_PERSONAL_USER_AGENT: 'Mozilla/5.0 test agent',
}
const noNetwork: FetchLike = async () => {
  throw new Error('no network in tests')
}

let rt: Runtime | null = null
afterEach(async () => {
  await rt?.stop()
  rt = null
})

async function boot(
  env: Record<string, string> = {},
  extra: Parameters<typeof createRuntime>[1] = {},
) {
  const events: Record<string, unknown>[] = []
  rt = await createRuntime(loadEnv({ DATABASE_URL: 'pglite://memory', ...env }), {
    fetch: noNetwork,
    blobs: memoryContentStore(),
    messenger: fakeMessenger({ idPrefix: 'zns' }),
    pollingIntervalSeconds: 1,
    now: () => NOON,
    sleep: async () => {},
    log: (e) => events.push(e),
    ...extra,
  })
  return { rt, events }
}

async function seedVenue(r: Runtime, n: number) {
  const at = new Date(NOON.getTime() - 30 * DAY).toISOString()
  const phone = `+8490${String(2_000_000 + n).padStart(7, '0')}`
  const meta = {
    source: 'osm' as const,
    sourceRef: `node/${900 + n}`,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  await ingestCandidate(
    r.db,
    { kind: 'service', id: 'seed' },
    {
      source: 'osm',
      sourceRef: meta.sourceRef,
      fetchedAt: at,
      observations: [
        { ...meta, field: 'name', value: `Agent Arena ${n} Sigma${n}` },
        {
          ...meta,
          field: 'location',
          value: { lat: 10.6 + n * 0.05, lng: 106.6 + n * 0.05, accuracyM: 10 },
        },
        { ...meta, field: 'phone', value: phone },
      ],
    },
    { now: new Date(at) },
  )
  return phone
}

/** A model reader that answers prices and opening hours, as the crawler would map them. */
const pricesReader: ConversationReader = {
  id: 'llm-fake@conversation-v1',
  availability: () => ({ enabled: true }),
  async read() {
    return {
      reading: {
        intent: 'answer',
        venueStatus: 'open',
        statusNotice: null,
        pitchTypes: ['7'],
        pitchCount: null,
        prices: [
          { text: '7: 17h-22h 650k/h', pitch: '7', days: null, time: '17h-22h', amount: '650k/h' },
        ],
        openingHours: '5h - 23h',
        phones: [],
        zalo: [],
        declined: [],
        confidence: 0.9,
      },
      usage: { inputTokens: 1, outputTokens: 1 },
    }
  },
}

describe('runtime wiring', () => {
  test('off by default: no session is opened', async () => {
    let opened = 0
    const { rt, events } = await boot(
      {},
      { connectZalo: async () => (opened++, fakeZcaSession().session) },
    )
    expect(rt.agent).toBeNull()
    expect(opened).toBe(0)
    expect(events.find((e) => String(e.event).startsWith('inquiry_agent'))).toBeUndefined()
    expect(await rt.scheduler.execute('inquiry_agent_tick')).toEqual({
      job: 'inquiry_agent_tick',
      status: 'disabled',
    })
  })

  test('on without credentials, with a refused login or a bad file: off with a code', async () => {
    const a = await boot({ INQUIRY_AGENT: 'true' })
    expect(a.rt.agent).toBeNull()
    expect(a.events).toContainEqual({
      event: 'inquiry_agent_off',
      code: 'zalo_credentials_missing',
    })
    // Switched on, but no session in this worker: the job has no handler and stays disabled.
    expect(await a.rt.scheduler.execute('inquiry_agent_tick')).toMatchObject({
      status: 'disabled',
    })
    await a.rt.stop()
    const b = await boot(
      { INQUIRY_AGENT: 'true', ...CREDS },
      {
        connectZalo: async () => {
          throw new Error('login refused')
        },
      },
    )
    expect(b.rt.agent).toBeNull()
    expect(b.events).toContainEqual({
      event: 'inquiry_agent_off',
      code: 'zalo_login_failed',
      name: 'Error',
    })
    await b.rt.stop()
    const c = await boot({
      INQUIRY_AGENT: 'true',
      ZALO_PERSONAL_CREDENTIALS_FILE: '/nonexistent/z.json',
    })
    expect(c.events).toContainEqual({
      event: 'inquiry_agent_off',
      code: 'zalo_credentials_invalid',
    })
    // No log line carries a credential value.
    for (const e of [...a.events, ...b.events, ...c.events]) {
      expect(JSON.stringify(e)).not.toContain('not-real')
    }
  }, 180_000) // three runtime boots, each migrating a fresh database

  test('on with credentials: the listener starts, the scheduler runs the tick, stop is clean', async () => {
    const fake = fakeZcaSession()
    const { rt, events } = await boot(
      { INQUIRY_AGENT: 'true', ...CREDS },
      { connectZalo: async () => fake.session },
    )
    expect(rt.agent).not.toBeNull()
    expect(fake.started).toBe(1)
    expect(events).toContainEqual({ event: 'inquiry_agent_started', llmReader: false })
    expect(await rt.scheduler.execute('inquiry_agent_tick')).toMatchObject({
      job: 'inquiry_agent_tick',
      status: 'succeeded',
      errorCode: null,
    })
    expect(events.find((e) => e.event === 'agent_tick')).toMatchObject({
      at: NOON.toISOString(),
      failed: [],
    })
    await rt.agent!.stop()
    expect(fake.stopped).toBe(1)
  })
})

describe('a conversation through the worker', () => {
  test('start, approve, send, reply, read, follow-up; ZNS never touches it', async () => {
    const { rt } = await boot()
    const phone = await seedVenue(rt, 1)
    await planInquiryTasks(rt.db, VERIFICATION_ACTOR, { now: NOON })
    const fake = fakeZcaSession()
    let now = NOON
    const logs: Record<string, unknown>[] = []
    const agent = inquiryAgent({
      db: rt.db,
      session: fake.session,
      reader: agentReader(pricesReader),
      killSwitch: false,
      now: () => now,
      sleep: async () => {},
      log: (e) => logs.push(e),
    })

    // Tick 1: an opener draft (draft_only is the default); nothing is sent.
    const t1 = await agent.tick()
    expect(t1.failed).toEqual([])
    expect(t1.start).toMatchObject({ started: 1 })
    expect(fake.sent()).toEqual([])
    const [conv] = await listAgentConversations(rt.db, OPERATOR, {})
    expect(conv!.pendingMessage?.status).toBe('draft')

    // The verification tick runs too: the venue is the agent's, ZNS sends nothing to it.
    const zns = fakeMessenger({ idPrefix: 'zns2' })
    await runVerificationTick({
      db: rt.db,
      messenger: zns,
      interpreter: {
        id: 'none',
        interpret: async () => ({ verdict: 'unclear', answers: [], interpreter: 'none' }),
      },
      now: () => now,
    })
    expect(zns.outbox.filter((m) => m.to === phone)).toEqual([])

    // The owner approves; once due, the next tick looks the phone up and sends.
    await approveAgentDraft(rt.db, OPERATOR, conv!.pendingMessage!.id, {}, { now })
    now = new Date(NOON.getTime() + 25 * MIN)
    const t2 = await agent.tick()
    expect(t2.send).toMatchObject({ sent: 1 })
    const uid = `uid-${phone.slice(1)}`
    expect(fake.sent()).toHaveLength(1)
    expect(fake.sent()[0]!.uid).toBe(uid)
    expect(fake.calls.map((c) => c.op)).toEqual(['findUser', 'typing', 'send'])

    // The venue answers; the listener records it once even when replayed.
    const reply = {
      providerMessageId: 'm-1',
      providerUserId: uid,
      fromSelf: false,
      text: 'details',
      occurredAt: new Date(now.getTime() + MIN),
    }
    now = new Date(now.getTime() + 2 * MIN)
    await agent.handlers.onInbound(reply)
    await agent.handlers.onInbound(reply)
    // An unknown thread is ignored (never stored).
    await agent.handlers.onInbound({
      ...reply,
      providerMessageId: 'm-x',
      providerUserId: 'stranger',
    })
    expect(logs.filter((l) => l.event === 'agent_inbound')).toEqual([
      { event: 'agent_inbound', status: 'recorded' },
      { event: 'agent_inbound', status: 'duplicate' },
    ])

    // Tick 3 reads the turn: facts become observations; a follow-up draft asks the rest.
    now = new Date(now.getTime() + MIN)
    const t3 = await agent.tick()
    expect(t3.turns).toMatchObject({ read: 1 })
    const detail = await getAgentConversation(rt.db, OPERATOR, conv!.id)
    const facts = detail.facts.map((f) => f.field).sort()
    expect(facts).toEqual(['opening_hours', 'price', 'status'])
    expect(detail.transcript.filter((e) => e.kind === 'inbound_message')).toHaveLength(1)
    expect(detail.pendingMessage?.status).toBe('draft')
    // Only what is still missing is asked.
    expect(detail.pendingMessage?.fragments?.map((f) => f.split('#')[0])).toEqual([
      'ack.thanks',
      'ask.pitch_types',
      'ask.booking_contact',
    ])
    expect(JSON.stringify(logs)).not.toContain('details')
    expect(JSON.stringify(logs)).not.toContain(phone)
  })

  test('the personal messenger refuses template messages (the ADR 0028 path)', async () => {
    const { rt } = await boot()
    const agent = inquiryAgent({
      db: rt.db,
      session: fakeZcaSession().session,
      reader: agentReader(null),
      killSwitch: false,
    })
    const err = await agent.messenger
      .send({
        channel: 'zalo',
        to: '+84901234567',
        templateId: 'venue_confirm_details',
        templateVersion: 1,
        params: {},
        trackingId: 't',
      })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VerificationError)
    expect((err as VerificationError).problemCode).toBe('messenger_not_configured')
  })

  test('a lost session pauses sending; the kill switch stops starts and sends', async () => {
    const { rt } = await boot()
    await seedVenue(rt, 2)
    await planInquiryTasks(rt.db, VERIFICATION_ACTOR, { now: NOON })
    const logs: Record<string, unknown>[] = []
    const killed = inquiryAgent({
      db: rt.db,
      session: fakeZcaSession().session,
      reader: agentReader(null),
      killSwitch: true,
      now: () => NOON,
      log: (e) => logs.push(e),
    })
    const k = await killed.tick()
    expect(k.start).toMatchObject({ started: 0, skipped: 'kill_switch' })
    expect(k.send).toMatchObject({ sent: 0 })

    const agent = inquiryAgent({
      db: rt.db,
      session: fakeZcaSession().session,
      reader: agentReader(null),
      killSwitch: false,
      now: () => NOON,
      log: (e) => logs.push(e),
    })
    await agent.handlers.onSessionLost(3000)
    await agent.handlers.onSessionLost(3003)
    expect(logs.filter((l) => l.event === 'agent_session_lost')).toEqual([
      { event: 'agent_session_lost', code: 3000, paused: true },
      { event: 'agent_session_lost', code: 3003, paused: false },
    ])
    const s = await getAgentSettings(rt.db, AGENT_ACTOR, { now: NOON })
    expect(s).toMatchObject({ paused: true, pauseReason: 'auth_expired' })
    const t = await agent.tick()
    expect(t.start).toMatchObject({ skipped: 'paused' })
  })
})
