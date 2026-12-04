/**
 * Account safety of the inquiry agent on PGlite (ADR 0032): the send window, the kill
 * switch, warm-up and full caps, the unanswered limit, pauses on provider errors with
 * backoff and resume, concurrent senders and messages stuck in `sending`.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  DEFAULT_INQUIRY_AGENT_CONFIG as DEFAULTS,
  TransportError,
  approveAgentDraft,
  listAgentConversations,
  getAgentSettings,
  pauseAgent,
  pauseAgentForLostSession,
  queueOwnerMessage,
  resumeAgent,
  sendDueAgentMessages,
  startAgentConversations,
  sweepAgentConversations,
  updateAgentSettings,
  type InquiryAgentConfig,
} from '../../src/inquiry-agent'
import {
  DAY,
  H,
  MIN,
  NOW,
  RELAXED,
  at,
  createHarness,
  owner,
  service,
  type Harness,
  type Venue,
} from './harness'

let h: Harness

beforeAll(async () => {
  h = await createHarness()
})
afterAll(async () => {
  await h?.close()
})
beforeEach(async () => {
  await h.reset()
})

/** Starts conversations for these venues and approves their openers (draft_only). */
async function startAndApprove(venues: Venue[], now: Date, config: InquiryAgentConfig) {
  for (const v of venues) await h.addTask(v.id)
  const r = await startAgentConversations(h.t.db, service, { now, config, limit: venues.length })
  // Which venues were picked depends on task order (priority, then creation): approve what
  // was started rather than assuming the first ones.
  const pending = await listAgentConversations(h.t.db, owner, { pendingApproval: true, limit: 50 })
  for (const c of pending) {
    if (c.pendingMessage?.status !== 'draft') continue
    await approveAgentDraft(h.t.db, owner, c.pendingMessage.id, {}, { now, config })
  }
  return r
}

const settingsRow = () =>
  h.row<{
    paused: boolean
    pause_reason: string | null
    paused_until: string | null
    consecutive_errors: number
    rate_limit_strikes: number
  }>(sql`select paused, pause_reason, paused_until, consecutive_errors, rate_limit_strikes
         from agent_settings`)

describe('when messages may go out', () => {
  test('only 08:00-20:30 local; a block is logged once per message and reason', async () => {
    const v = await h.seedVenue()
    await startAndApprove([v], NOW, RELAXED)
    const evening = new Date('2026-12-07T13:30:00Z') // 20:30 local: the window has closed
    expect(await h.send(evening)).toEqual({ sent: 0, failed: 0, stopped: 'outside_send_window' })
    expect(await h.send(at(MIN, evening))).toMatchObject({ stopped: 'outside_send_window' })
    const early = new Date('2026-12-08T00:59:00Z') // 07:59 local, the next morning
    expect(await h.send(early)).toMatchObject({ stopped: 'outside_send_window' })
    expect(h.transport.sent).toHaveLength(0)
    expect(
      await h.rows(
        sql`select payload->>'reason' as reason from agent_transcript where kind = 'send_blocked'`,
      ),
    ).toEqual([{ reason: 'outside_send_window' }])
    expect(await h.send(new Date('2026-12-08T01:00:00Z'))).toMatchObject({ sent: 1 }) // 08:00
  })

  test('the kill switch stops starts and sends; pause-all holds until resumed', async () => {
    const v = await h.seedVenue()
    await h.addTask(v.id)
    expect(
      await startAgentConversations(h.t.db, service, {
        now: NOW,
        config: RELAXED,
        killSwitch: true,
      }),
    ).toEqual({ started: 0, finishedTasks: 0, skipped: 'kill_switch' })
    await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED })
    await approveAgentDraft(
      h.t.db,
      owner,
      (await h.conversation(v)).pendingMessage!.id,
      {},
      { now: NOW, config: RELAXED },
    )
    expect(await h.send(NOW, RELAXED, { killSwitch: true })).toMatchObject({
      sent: 0,
      stopped: 'kill_switch',
    })

    const paused = await pauseAgent(h.t.db, owner, { now: NOW, killSwitch: true })
    expect(paused).toMatchObject({
      paused: true,
      pauseReason: 'owner',
      pausedUntil: null,
      killSwitch: true,
    })
    await pauseAgent(h.t.db, owner, { now: NOW })
    expect(await h.count('agent_transcript', `kind = 'transport_paused'`)).toBe(1)
    expect(await h.send(at(DAY))).toMatchObject({ sent: 0, stopped: 'paused' })
    const v2 = await h.seedVenue()
    await h.addTask(v2.id)
    expect(
      await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED }),
    ).toMatchObject({
      skipped: 'paused',
    })
    expect((await sweepAgentConversations(h.t.db, service, { now: at(DAY) })).resumed).toBe(false)

    expect(await resumeAgent(h.t.db, owner, { now: at(DAY) })).toMatchObject({
      paused: false,
      pauseReason: null,
    })
    expect(
      await h.rows(
        sql`select author, payload from agent_transcript where kind = 'transport_resumed'`,
      ),
    ).toEqual([{ author: 'owner', payload: { after: 'owner' } }])
    // Resuming a running transport changes nothing.
    await resumeAgent(h.t.db, owner, { now: at(DAY) })
    expect(await h.count('agent_transcript', `kind = 'transport_resumed'`)).toBe(1)
    expect(await h.send(at(DAY))).toMatchObject({ sent: 1 })
  })

  test('a lost session pauses sending until resumed; a second call is a no-op', async () => {
    const v = await h.seedVenue()
    await startAndApprove([v], NOW, RELAXED)
    expect(await pauseAgentForLostSession(h.t.db, service, { now: NOW })).toEqual({ paused: true })
    expect(await pauseAgentForLostSession(h.t.db, service, { now: at(MIN) })).toEqual({
      paused: false,
    })
    expect(await settingsRow()).toMatchObject({
      paused: true,
      pause_reason: 'auth_expired',
      paused_until: null,
    })
    expect(await h.count('agent_transcript', `kind = 'transport_paused'`)).toBe(1)
    expect(await h.send(at(H))).toMatchObject({ sent: 0, stopped: 'paused' })
    await resumeAgent(h.t.db, owner, { now: at(H) })
    expect(await h.send(at(H))).toMatchObject({ sent: 1 })

    // The owner's own pause is kept as the owner's.
    await pauseAgent(h.t.db, owner, { now: at(2 * H) })
    expect(await pauseAgentForLostSession(h.t.db, service, { now: at(2 * H) })).toEqual({
      paused: false,
    })
    expect((await settingsRow()).pause_reason).toBe('owner')
  })
})

describe('caps', () => {
  test('warm-up day 0: three new contacts a day, one an hour, spaced', async () => {
    const vs = await Promise.all([1, 2, 3, 4].map(() => h.seedVenue()))
    expect(await startAndApprove(vs, NOW, DEFAULTS)).toMatchObject({ started: 3, skipped: null })
    expect(await h.count('agent_conversations')).toBe(3)
    // Budget used up by the waiting openers.
    expect(await startAgentConversations(h.t.db, service, { now: NOW })).toMatchObject({
      started: 0,
      skipped: 'daily_budget',
    })
    const t1 = at(DEFAULTS.delays.openerSpreadMin * MIN)
    expect(await h.send(t1, DEFAULTS)).toMatchObject({ sent: 1 })
    expect(await h.send(at(30 * MIN, t1), DEFAULTS)).toMatchObject({ sent: 0 })
    expect(
      await h.rows(
        sql`select distinct payload->>'reason' as reason from agent_transcript where kind = 'send_blocked'`,
      ),
    ).toEqual([{ reason: 'new_contacts_per_hour' }])
    expect(await h.send(at(H + MIN, t1), DEFAULTS)).toMatchObject({ sent: 1 })
    expect(await h.send(at(2 * H + 2 * MIN, t1), DEFAULTS)).toMatchObject({ sent: 1 })
    expect(h.transport.sent).toHaveLength(3)

    const s = await getAgentSettings(h.t.db, owner, { now: at(2 * H + 3 * MIN, t1) })
    expect(s.usage).toMatchObject({
      newContactsToday: 3,
      caps: { newContactsPerDay: 3, newContactsPerHour: 1, messagesPerHour: 8 },
      warmupDay: 0,
    })
    // Day 0 is spent; the next local day has a budget again.
    expect(await startAgentConversations(h.t.db, service, { now: at(3 * H) })).toMatchObject({
      skipped: 'daily_budget',
    })
    expect(await startAgentConversations(h.t.db, service, { now: at(DAY) })).toMatchObject({
      started: 1,
    })
  })

  test('warm-up steps follow the account age; the full caps after two weeks', async () => {
    const day = (n: number) =>
      updateAgentSettings(
        h.t.db,
        owner,
        { accountStartedAt: at(-n * DAY).toISOString() },
        { now: NOW },
      )
    expect((await day(3)).usage.caps).toEqual({
      newContactsPerDay: 6,
      newContactsPerHour: 2,
      messagesPerHour: 12,
    })
    expect((await day(7)).usage).toMatchObject({ warmupDay: 7, caps: { newContactsPerDay: 10 } })
    expect((await day(14)).usage).toMatchObject({
      warmupDay: null,
      caps: { newContactsPerDay: 15, newContactsPerHour: 4, messagesPerHour: 20 },
    })
    expect(await h.count('agent_transcript', `kind = 'warmup_set'`)).toBe(3)
  })

  test('daily cap and hourly message cap (custom config)', async () => {
    const cfg: InquiryAgentConfig = {
      ...RELAXED,
      caps: { newContactsPerDay: 2, newContactsPerHour: 2, messagesPerHour: 3 },
    }
    const vs = await Promise.all([1, 2, 3].map(() => h.seedVenue()))
    expect(await startAndApprove(vs, NOW, cfg)).toMatchObject({ started: 2 })
    expect(await h.send(NOW, cfg)).toMatchObject({ sent: 2 })
    // Two owner messages to one venue: the third message this hour is held back.
    const c = await h.conversation(vs[0]!)
    await h.inbound(vs[0]!, 'v-1', 'hello', at(MIN))
    await queueOwnerMessage(
      h.t.db,
      owner,
      c.id,
      { text: 'Thanks, one question' },
      { now: at(2 * MIN) },
    )
    expect(await h.send(at(2 * MIN), cfg)).toMatchObject({ sent: 1 })
    await queueOwnerMessage(h.t.db, owner, c.id, { text: 'And another one' }, { now: at(3 * MIN) })
    expect(await h.send(at(3 * MIN), cfg)).toMatchObject({ sent: 0, stopped: 'messages_per_hour' })
    expect(await h.send(at(H + 3 * MIN), cfg)).toMatchObject({ sent: 1 })
  })

  test('at most two unanswered messages per venue', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await queueOwnerMessage(h.t.db, owner, c.id, { text: 'Hello again' }, { now: at(MIN) })
    expect(await h.send(at(MIN))).toMatchObject({ sent: 1 })
    await queueOwnerMessage(h.t.db, owner, c.id, { text: 'Are you there?' }, { now: at(2 * MIN) })
    expect(await h.send(at(2 * MIN))).toMatchObject({ sent: 0, stopped: null })
    expect(
      await h.rows(
        sql`select payload->>'reason' as reason from agent_transcript where kind = 'send_blocked'`,
      ),
    ).toEqual([{ reason: 'unanswered_limit' }])
    // The venue answers: the message may go.
    await h.inbound(v, 'v-1', 'yes?', at(H))
    expect(await h.send(at(H + MIN))).toMatchObject({ sent: 1 })
  })

  test('a venue left with two unanswered messages is given up when the task comes back', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await queueOwnerMessage(h.t.db, owner, c.id, { text: 'Hello again' }, { now: at(MIN) })
    await h.send(at(MIN))
    // The conversation ends without a reply, the task returns later.
    await h.t.raw.execute(
      sql`update agent_conversations set status = 'no_reply', ended_at = now() where id = ${c.id}`,
    )
    await h.t.raw.execute(
      sql`update venue_inquiries set status = 'no_reply' where id = ${c.inquiryId}`,
    )
    await h.t.raw.execute(
      sql`update verification_tasks set status = 'open', claimed_by = null, claim_expires_at = null where venue_id = ${v.id}`,
    )
    expect(
      await startAgentConversations(h.t.db, service, { now: at(4 * DAY), config: RELAXED }),
    ).toEqual({
      started: 0,
      finishedTasks: 1,
      skipped: null,
    })
    expect(await h.task(v.id)).toMatchObject({ status: 'done', outcome: 'no_answer' })
    expect(
      await h.row(sql`select phone_unreachable_count as n from venues where id = ${v.id}`),
    ).toEqual({ n: 1 })
  })

  test('a venue with one unanswered opener gets a follow-up greeting next time', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.t.raw.execute(
      sql`update agent_conversations set status = 'no_reply', ended_at = now() where id = ${c.id}`,
    )
    await h.t.raw.execute(
      sql`update venue_inquiries set status = 'no_reply' where id = ${c.inquiryId}`,
    )
    await h.t.raw.execute(
      sql`update verification_tasks set status = 'open', claimed_by = null, claim_expires_at = null where venue_id = ${v.id}`,
    )
    expect(
      await startAgentConversations(h.t.db, service, { now: at(4 * DAY), config: RELAXED }),
    ).toMatchObject({
      started: 1,
    })
    const next = await h.conversation(v)
    expect(next.id).not.toBe(c.id)
    expect(next.pendingMessage!.fragments![0]).toMatch(/^greeting\.followup#/)
    expect(
      await h.row(sql`select attempt from venue_inquiries where id = ${next.inquiryId}`),
    ).toEqual({ attempt: 2 })
  })
})

describe('provider errors', () => {
  async function approvedOpener(config: InquiryAgentConfig = RELAXED) {
    const v = await h.seedVenue()
    await startAndApprove([v], NOW, config)
    return v
  }

  for (const kind of ['blocked', 'auth_expired'] as const) {
    test(`${kind}: the transport pauses until the owner resumes`, async () => {
      const v = await approvedOpener()
      h.transport.failNext('send', new TransportError(kind, '-1'))
      expect(await h.send(NOW)).toEqual({ sent: 0, failed: 1, stopped: null })
      expect(await settingsRow()).toMatchObject({
        paused: true,
        pause_reason: kind,
        paused_until: null,
        consecutive_errors: 1,
      })
      const o = (await h.conversation(v)).pendingMessage!
      expect(o).toMatchObject({ status: 'approved', attempts: 1, lastError: kind })
      expect(await h.send(at(DAY))).toMatchObject({ stopped: 'paused' })
      expect((await sweepAgentConversations(h.t.db, service, { now: at(DAY) })).resumed).toBe(false)
      await resumeAgent(h.t.db, owner, { now: at(DAY) })
      expect(await settingsRow()).toMatchObject({ paused: false, consecutive_errors: 0 })
      expect(await h.send(at(DAY))).toMatchObject({ sent: 1 })
    })
  }

  test('rate_limited: exponential backoff, automatic resume, strikes reset on success', async () => {
    const v = await approvedOpener()
    h.transport.failNext('send', new TransportError('rate_limited', '-2'))
    await h.send(NOW)
    const s1 = await settingsRow()
    expect(s1).toMatchObject({ paused: true, pause_reason: 'rate_limited', rate_limit_strikes: 1 })
    expect(new Date(s1.paused_until!).getTime()).toBe(
      at(DEFAULTS.backoff.rateLimitedBaseMin * MIN).getTime(),
    )
    expect(await h.send(at(30 * MIN))).toMatchObject({ stopped: 'paused' })

    // After the pause, the next failure backs off twice as long.
    h.transport.failNext('send', new TransportError('rate_limited', '-2'))
    await h.send(at(61 * MIN))
    const s2 = await settingsRow()
    expect(s2.rate_limit_strikes).toBe(2)
    expect(new Date(s2.paused_until!).getTime()).toBe(
      at(61 * MIN + 2 * DEFAULTS.backoff.rateLimitedBaseMin * MIN).getTime(),
    )
    expect(
      await h.rows(sql`select payload from agent_transcript where kind = 'transport_resumed'`),
    ).toEqual([{ payload: { automatic: true, after: 'rate_limited' } }])

    // The sweep ends the pause when its time is up; the send then clears the strikes.
    expect((await sweepAgentConversations(h.t.db, service, { now: at(4 * H) })).resumed).toBe(true)
    expect(await h.send(at(4 * H))).toMatchObject({ sent: 1 })
    expect(await settingsRow()).toMatchObject({
      paused: false,
      rate_limit_strikes: 0,
      consecutive_errors: 0,
    })
    expect((await h.conversation(v)).inquiryStatus).toBe('sent')
  })

  test('transient errors pause after three in a row', async () => {
    await approvedOpener()
    for (let i = 0; i < 3; i++) {
      h.transport.failNext('send', new Error('socket hang up'))
      expect(await h.send(at(i * MIN))).toMatchObject({ failed: 1 })
    }
    const s = await settingsRow()
    expect(s).toMatchObject({ paused: true, pause_reason: 'error_backoff', consecutive_errors: 3 })
    expect(new Date(s.paused_until!).getTime()).toBe(
      at(2 * MIN + DEFAULTS.backoff.transientPauseMin * MIN).getTime(),
    )
    expect(await h.count('agent_transcript', `kind = 'send_failed'`)).toBe(3)
    expect(await h.send(at(20 * MIN))).toMatchObject({ sent: 1 })
  })

  test('a message failing too often is given up and handed to the owner', async () => {
    const cfg: InquiryAgentConfig = {
      ...RELAXED,
      backoff: { ...RELAXED.backoff, maxSendAttempts: 2, transientErrorsBeforePause: 10 },
    }
    const v = await approvedOpener(cfg)
    const id = (await h.conversation(v)).pendingMessage!.id
    h.transport.failNext('send', new Error('boom'))
    await h.send(NOW, cfg)
    h.transport.failNext('send', new Error('boom'))
    await h.send(at(MIN), cfg)
    expect(await h.row(sql`select status, attempts from agent_outbox where id = ${id}`)).toEqual({
      status: 'failed',
      attempts: 2,
    })
    expect(await h.conversation(v)).toMatchObject({
      status: 'needs_human',
      handoffReason: 'send_failed',
    })
    expect(await h.send(at(2 * MIN), cfg)).toMatchObject({ sent: 0 })
    expect(h.transport.sent).toHaveLength(0)
  })

  test('a contact that is not on Zalo: wrong number, never retried', async () => {
    const v = await h.seedVenue({ account: false })
    await startAndApprove([v], NOW, RELAXED)
    expect(await h.send(NOW)).toEqual({ sent: 0, failed: 1, stopped: null })
    const c = await h.conversation(v)
    expect(c).toMatchObject({ status: 'wrong_number', inquiryStatus: 'wrong_number' })
    expect(await h.row(sql`select lookup_status, provider_user_id from agent_contacts`)).toEqual({
      lookup_status: 'not_found',
      provider_user_id: null,
    })
    expect(await settingsRow()).toMatchObject({ paused: false, consecutive_errors: 0 })
    expect(await h.task(v.id)).toMatchObject({ status: 'done' })
    expect(
      await h.row(sql`select phone_unreachable_count as n from venues where id = ${v.id}`),
    ).toEqual({ n: 1 })
    expect(await h.send(at(MIN))).toMatchObject({ sent: 0, failed: 0 })
    expect(h.transport.lookups).toEqual([v.phone])
  })
})

describe('concurrency', () => {
  test('two senders never send one message twice and keep the gap between new contacts', async () => {
    await updateAgentSettings(
      h.t.db,
      owner,
      { accountStartedAt: at(-30 * DAY).toISOString() },
      { now: NOW },
    )
    const vs = await Promise.all([1, 2, 3].map(() => h.seedVenue()))
    await startAndApprove(vs, NOW, DEFAULTS)
    const t1 = at(DEFAULTS.delays.openerSpreadMin * MIN)
    const both = await Promise.all([
      sendDueAgentMessages(h.t.db, service, h.messenger, { now: t1 }),
      sendDueAgentMessages(h.t.db, service, h.messenger, { now: t1 }),
    ])
    expect(both[0]!.sent + both[1]!.sent).toBe(1)
    expect(h.transport.sent).toHaveLength(1)
    // Later runs send the rest, one new contact per gap.
    expect(await h.send(at(16 * MIN, t1), DEFAULTS)).toMatchObject({ sent: 1 })
    expect(await h.send(at(32 * MIN, t1), DEFAULTS)).toMatchObject({ sent: 1 })
    expect(new Set(h.transport.sent.map((s) => s.providerUserId)).size).toBe(3)
    expect(
      await h.row(sql`select count(*)::int as n, count(distinct outbox_id)::int as d
        from agent_transcript where kind = 'outbound_message'`),
    ).toEqual({ n: 3, d: 3 })
  })

  test('a message stuck in sending blocks the sender, then is failed and never resent', async () => {
    const v = await h.seedVenue()
    await startAndApprove([v], NOW, RELAXED)
    const id = (await h.conversation(v)).pendingMessage!.id
    await h.t.raw.execute(
      sql`update agent_outbox set status = 'sending', sending_at = ${NOW.toISOString()}::timestamptz where id = ${id}`,
    )
    expect(await h.send(at(MIN))).toMatchObject({ sent: 0, stopped: 'in_flight' })
    expect(await sweepAgentConversations(h.t.db, service, { now: at(5 * MIN) })).toMatchObject({
      stuckFailed: 0,
    })
    expect(await sweepAgentConversations(h.t.db, service, { now: at(11 * MIN) })).toMatchObject({
      stuckFailed: 1,
    })
    expect(await h.row(sql`select status, last_error from agent_outbox where id = ${id}`)).toEqual({
      status: 'failed',
      last_error: 'send_unknown',
    })
    expect(await h.conversation(v)).toMatchObject({
      status: 'needs_human',
      handoffReason: 'send_failed',
    })
    expect(await h.send(at(12 * MIN))).toMatchObject({ sent: 0, stopped: null })
    expect(h.transport.sent).toHaveLength(0)
  })
})
