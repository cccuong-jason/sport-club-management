/**
 * Inquiry agent conversations end to end on PGlite (ADR 0032): start, draft, approval,
 * throttled send, venue replies, the reader's turn, observations with evidence, the
 * follow-up questions and the close; auto mode; idempotent inbound messages and turns.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  DEFAULT_INQUIRY_AGENT_CONFIG as DEFAULTS,
  approveAgentDraft,
  getAgentConversation,
  getAgentSettings,
  processAgentTurns,
  startAgentConversations,
  updateAgentSettings,
} from '../../src/inquiry-agent'
import {
  dispatchInquiries,
  fakeMessenger,
  processInquiryReplies,
  rulesReplyInterpreter,
} from '../../src/venue-verification'
import {
  DAY,
  H,
  MIN,
  NOW,
  RELAXED,
  answer,
  at,
  createHarness,
  owner,
  scriptedReader,
  service,
  type Harness,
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

const PRICE = {
  pitchType: '7',
  dayType: 'any',
  from: '17:00',
  to: '22:00',
  amountVnd: 500_000,
  unit: 'hour',
}
const HOURS = [{ days: [0, 1, 2, 3, 4, 5, 6], open: '06:00', close: '23:00' }]

describe('a conversation in draft_only mode, with the default pacing', () => {
  test('opener, approval with an edit, send, answers, follow-up, close', async () => {
    const v = await h.seedVenue()
    const taskId = await h.addTask(v.id)

    // Start: the inquiry (draft), the conversation and the opener draft.
    expect(await startAgentConversations(h.t.db, service, { now: NOW })).toEqual({
      started: 1,
      finishedTasks: 0,
      skipped: null,
    })
    const c0 = await h.conversation(v)
    expect(c0).toMatchObject({
      venueId: v.id,
      status: 'active',
      controller: 'agent',
      inquiryStatus: 'draft',
      contactPhone: v.phone,
      transport: 'zalo_personal',
      questionTurns: 1,
      slots: { operating: 'asked', pitch_types: 'open', prices: 'open' },
    })
    const opener = c0.pendingMessage!
    expect(opener).toMatchObject({ status: 'draft', author: 'agent', purpose: 'opener' })
    expect(opener.fragments).toEqual([
      expect.stringMatching(/^greeting\.first#\d$/),
      expect.stringMatching(/^ask\.operating#\d$/),
    ])
    expect(opener.text).toContain(v.name)
    expect(await h.inquiry(c0.inquiryId)).toMatchObject({
      status: 'draft',
      template_id: 'venue_agent_conversation',
    })
    expect(await h.task(v.id)).toMatchObject({ id: taskId, status: 'claimed' })

    // Nothing goes out before the owner approves.
    expect(await h.send(at(30 * MIN), DEFAULTS)).toEqual({ sent: 0, failed: 0, stopped: null })
    expect(h.transport.sent).toHaveLength(0)

    // Approve with an edit: the agent's text is kept next to the owner's.
    const approved = await approveAgentDraft(
      h.t.db,
      owner,
      opener.id,
      { text: `${opener.text} (edited)` },
      { now: NOW },
    )
    expect(approved).toMatchObject({ status: 'approved', edited: true })
    const notBefore = new Date(approved.notBefore!)
    expect(notBefore.getTime()).toBeGreaterThanOrEqual(NOW.getTime())
    expect(notBefore.getTime()).toBeLessThanOrEqual(
      at(DEFAULTS.delays.openerSpreadMin * MIN).getTime(),
    )
    expect(
      await h.row<{ original_text: string }>(
        sql`select original_text from agent_outbox where id = ${opener.id}`,
      ),
    ).toEqual({ original_text: opener.text })

    // The gate holds it until its time, then it goes out.
    if (notBefore.getTime() > NOW.getTime()) {
      expect(await h.send(new Date(notBefore.getTime() - 1), DEFAULTS)).toMatchObject({ sent: 0 })
    }
    const sentAt = notBefore
    expect(await h.send(sentAt, DEFAULTS)).toEqual({ sent: 1, failed: 0, stopped: null })
    expect(h.transport.lookups).toEqual([v.phone])
    expect(h.transport.typing).toEqual([v.uid])
    expect(h.transport.sent).toEqual([
      { providerUserId: v.uid, text: `${opener.text} (edited)`, providerMessageId: 'z1-1' },
    ])
    const c1 = await h.conversation(v)
    expect(c1).toMatchObject({ inquiryStatus: 'sent', pendingMessage: null })
    expect(c1.lastOutboundAt).toBe(sentAt.toISOString())
    expect(
      await h.row(
        sql`select lookup_status, provider_user_id, first_contacted_at::text = ${sentAt.toISOString()}::timestamptz::text as first
            from agent_contacts`,
      ),
    ).toEqual({ lookup_status: 'found', provider_user_id: v.uid, first: true })
    const s1 = await getAgentSettings(h.t.db, owner, { now: sentAt })
    expect(s1).toMatchObject({
      accountStartedAt: sentAt.toISOString(),
      lastSentAt: sentAt.toISOString(),
      usage: { newContactsToday: 1, newContactsLastHour: 1, messagesLastHour: 1, warmupDay: 0 },
    })

    // The venue answers two things.
    const t2 = at(2 * H)
    expect(await h.inbound(v, 'v-1', 'Still open, we have 5 and 7 a side', t2)).toEqual({
      status: 'recorded',
      conversationId: c0.id,
    })
    expect((await h.conversation(v)).inquiryStatus).toBe('replied')
    const reader = scriptedReader({
      answers: [answer('status', 'open'), answer('pitch_types', ['5', '7'])],
    })
    expect(await processAgentTurns(h.t.db, service, reader, { now: at(1 * MIN, t2) })).toEqual({
      read: 1,
      replies: 1,
      handoffs: 0,
      failed: 0,
    })
    expect(reader.contexts).toHaveLength(1)
    expect(reader.contexts[0]).toMatchObject({
      venueName: v.name,
      pendingSlots: ['operating'],
      history: [{ author: 'agent', text: `${opener.text} (edited)` }],
      newMessages: [{ author: 'venue', text: 'Still open, we have 5 and 7 a side' }],
    })

    // Observations with source operator_inquiry, linked to the venue's message.
    const obs = await h.rows<{ id: string; field: string; extractor: string }>(sql`
      select id, field, extractor from observations
      where venue_id = ${v.id} and source = 'operator_inquiry' order by field`)
    expect(obs.map((o) => [o.field, o.extractor])).toEqual([
      ['pitch_types', 'test-reader'],
      ['status', 'test-reader'],
    ])
    const inboundId = (
      await h.row<{ id: string }>(
        sql`select id from agent_transcript where provider_message_id = 'v-1'`,
      )
    ).id
    const detail = await getAgentConversation(h.t.db, owner, c0.id)
    expect(detail.facts.map((f) => [f.field, f.transcriptIds])).toEqual([
      ['pitch_types', [inboundId]],
      ['status', [inboundId]],
    ])
    expect(detail.slots).toEqual({
      operating: 'answered',
      pitch_types: 'answered',
      prices: 'asked',
      opening_hours: 'asked',
      booking_contact: 'open',
    })
    // The follow-up asks only what is still open, two questions at most.
    const followUp = detail.pendingMessage!
    expect(followUp).toMatchObject({ status: 'draft', purpose: 'question' })
    expect(followUp.fragments!.map((f) => f.split('#')[0])).toEqual([
      'ack.thanks',
      'ask.prices',
      'ask.opening_hours',
    ])

    // Approved a minute later; it waits for the human reaction time, then goes out.
    const a2 = await approveAgentDraft(h.t.db, owner, followUp.id, {}, { now: at(MIN, t2) })
    expect(new Date(a2.notBefore!).getTime()).toBeGreaterThanOrEqual(
      t2.getTime() + DEFAULTS.delays.replyMinSec * 1000,
    )
    expect(await h.send(at(5 * MIN, t2), DEFAULTS)).toMatchObject({ sent: 1 })

    // The venue answers the rest: all slots settled, the agent thanks and completes.
    const t3 = at(3 * H)
    await h.inbound(v, 'v-2', 'From 500k per hour, open 6 to 23, call this number', t3)
    const reader2 = scriptedReader({
      answers: [answer('price', PRICE), answer('opening_hours', HOURS), answer('phone', v.phone)],
    })
    expect(await processAgentTurns(h.t.db, service, reader2, { now: at(MIN, t3) })).toMatchObject({
      read: 1,
      replies: 1,
    })
    const done = await getAgentConversation(h.t.db, owner, c0.id)
    expect(done).toMatchObject({
      status: 'completed',
      inquiryStatus: 'closed_confirmed',
      slots: {
        operating: 'answered',
        pitch_types: 'answered',
        prices: 'answered',
        opening_hours: 'answered',
        booking_contact: 'answered',
      },
      pendingMessage: { purpose: 'closing', status: 'draft' },
    })
    expect(done.facts.map((f) => f.field).sort()).toEqual([
      'opening_hours',
      'phone',
      'pitch_types',
      'price',
      'status',
    ])
    expect(await h.task(v.id)).toMatchObject({ status: 'done', outcome: 'answered' })
    const ended = await h.row<{ ended_at: Date | null }>(
      sql`select ended_at from agent_conversations where id = ${c0.id}`,
    )
    expect(ended.ended_at).not.toBeNull()

    // The closing still goes out (approved by the owner); the inquiry stays closed.
    await approveAgentDraft(h.t.db, owner, done.pendingMessage!.id, {}, { now: at(2 * MIN, t3) })
    expect(await h.send(at(6 * MIN, t3), DEFAULTS)).toMatchObject({ sent: 1 })
    expect(h.transport.sent).toHaveLength(3)
    expect((await h.conversation(v)).inquiryStatus).toBe('closed_confirmed')

    expect(await h.kinds(c0.id)).toEqual([
      'conversation_started',
      'draft_created',
      'draft_edited',
      'draft_approved',
      'outbound_message',
      'inbound_message',
      'turn_read',
      'draft_created',
      'draft_approved',
      'outbound_message',
      'inbound_message',
      'turn_read',
      'draft_created',
      'conversation_completed',
      'draft_approved',
      'outbound_message',
    ])
  })
})

describe('auto mode', () => {
  test('drafts are approved with a human-like delay and the sender sends them', async () => {
    const settings = await updateAgentSettings(h.t.db, owner, { mode: 'auto' }, { now: NOW })
    expect(settings.mode).toBe('auto')
    expect(
      await h.rows(sql`select kind, author, conversation_id, payload from agent_transcript`),
    ).toEqual([
      {
        kind: 'mode_changed',
        author: 'owner',
        conversation_id: null,
        payload: { from: 'draft_only', to: 'auto' },
      },
    ])
    // The same mode again changes nothing.
    await updateAgentSettings(h.t.db, owner, { mode: 'auto' }, { now: NOW })
    expect(await h.count('agent_transcript')).toBe(1)

    const v = await h.seedVenue()
    await h.addTask(v.id)
    await startAgentConversations(h.t.db, service, { now: NOW })
    const c = await h.conversation(v)
    const opener = c.pendingMessage!
    expect(opener.status).toBe('approved')
    expect(await h.row(sql`select approved_by from agent_outbox where id = ${opener.id}`)).toEqual({
      approved_by: 'auto',
    })
    const notBefore = new Date(opener.notBefore!)
    expect(await h.send(notBefore, DEFAULTS)).toMatchObject({ sent: 1 })

    const t2 = at(H)
    await h.inbound(v, 'v-1', 'yes still open', t2)
    await processAgentTurns(
      h.t.db,
      service,
      scriptedReader({ answers: [answer('status', 'open')] }),
      {
        now: t2,
      },
    )
    const reply = (await h.conversation(v)).pendingMessage!
    expect(reply).toMatchObject({ status: 'approved', purpose: 'question' })
    const replyAt = new Date(reply.notBefore!)
    expect(replyAt.getTime() - t2.getTime()).toBeGreaterThanOrEqual(
      DEFAULTS.delays.replyMinSec * 1000,
    )
    expect(replyAt.getTime() - t2.getTime()).toBeLessThanOrEqual(DEFAULTS.delays.replyMaxSec * 1000)
    expect(await h.send(new Date(replyAt.getTime() - 1), DEFAULTS)).toMatchObject({ sent: 0 })
    expect(await h.send(replyAt, DEFAULTS)).toMatchObject({ sent: 1 })
    expect(h.transport.sent).toHaveLength(2)
    const kinds = await h.kinds(c.id)
    expect(kinds.filter((k) => k === 'draft_approved')).toHaveLength(2)
  })
})

describe('answers that cannot become observations', () => {
  test('an invalid value does not settle its slot: the follow-up asks it again', async () => {
    await updateAgentSettings(h.t.db, owner, { mode: 'auto' }, { now: NOW })
    const v = await h.seedVenue()
    await h.addTask(v.id)
    await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED })
    const c = await h.conversation(v)
    expect(await h.send(new Date(c.pendingMessage!.notBefore!), RELAXED)).toMatchObject({ sent: 1 })
    const t2 = at(H)
    await h.inbound(v, 'v-bad', 'open, pitches of seven', t2)
    // pitch_count must be a positive integer: -3 is dropped, pitch_types is kept.
    await processAgentTurns(
      h.t.db,
      service,
      scriptedReader({
        answers: [
          answer('status', 'open'),
          answer('pitch_types', ['7']),
          answer('pitch_count', -3),
        ],
      }),
      { now: t2, config: RELAXED },
    )
    const after = await h.conversation(v)
    expect(after.slots).toMatchObject({ operating: 'answered', pitch_types: 'answered' })
    const detail = await getAgentConversation(h.t.db, owner, c.id)
    expect(detail.facts.map((f) => f.field).sort()).toEqual(['pitch_types', 'status'])
  })

  test('only invalid answers: nothing is settled and the owner gets the conversation', async () => {
    await updateAgentSettings(h.t.db, owner, { mode: 'auto' }, { now: NOW })
    const v = await h.seedVenue()
    await h.addTask(v.id)
    await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED })
    const c = await h.conversation(v)
    await h.send(new Date(c.pendingMessage!.notBefore!), RELAXED)
    const t2 = at(H)
    await h.inbound(v, 'v-bad2', 'some price', t2)
    await processAgentTurns(
      h.t.db,
      service,
      scriptedReader({ answers: [answer('price', { amountVnd: -1 })] }),
      { now: t2, config: RELAXED },
    )
    const after = await h.conversation(v)
    expect(after.slots.prices).not.toBe('answered')
    expect(after).toMatchObject({ status: 'needs_human', handoffReason: 'unclear' })
    expect(await h.count('agent_fact_evidence')).toBe(0)
  })
})

describe('idempotency', () => {
  test('replayed inbound messages are recorded once, sequentially or concurrently', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    const t1 = at(H)
    expect((await h.inbound(v, 'v-1', 'hello', t1)).status).toBe('recorded')
    expect((await h.inbound(v, 'v-1', 'hello', t1)).status).toBe('duplicate')
    const many = await Promise.all([1, 2, 3].map(() => h.inbound(v, 'v-2', 'there', at(MIN, t1))))
    expect(many.map((r) => r.status).sort()).toEqual(['duplicate', 'duplicate', 'recorded'])
    expect(await h.count('agent_transcript', `kind = 'inbound_message'`)).toBe(2)
    expect(
      await h.count(
        'verification_events',
        `kind = 'inquiry_reply_received' and inquiry_id = '${c.inquiryId}'`,
      ),
    ).toBe(2)

    // Both unread messages are read in one turn, once.
    const reader = scriptedReader({ answers: [answer('status', 'open')] })
    expect(
      await processAgentTurns(h.t.db, service, reader, { now: at(2 * MIN, t1), config: RELAXED }),
    ).toMatchObject({ read: 1 })
    expect(reader.contexts[0]!.newMessages.map((m) => m.text)).toEqual(['hello', 'there'])
    expect(
      await processAgentTurns(h.t.db, service, reader, { now: at(3 * MIN, t1), config: RELAXED }),
    ).toEqual({
      read: 0,
      replies: 0,
      handoffs: 0,
      failed: 0,
    })
    expect(reader.contexts).toHaveLength(1)
    expect(await h.count('agent_transcript', `kind = 'turn_read'`)).toBe(2)

    // Two concurrent runs over a new message apply one turn.
    await h.inbound(v, 'v-3', 'and 7 a side', at(10 * MIN, t1))
    const twice = scriptedReader(
      { answers: [answer('pitch_types', ['7'])] },
      { answers: [answer('pitch_types', ['7'])] },
    )
    const runs = await Promise.all([
      processAgentTurns(h.t.db, service, twice, { now: at(11 * MIN, t1), config: RELAXED }),
      processAgentTurns(h.t.db, service, twice, { now: at(11 * MIN, t1), config: RELAXED }),
    ])
    expect(runs[0]!.read + runs[1]!.read).toBe(1)
    expect(await h.count('agent_transcript', `kind = 'turn_read'`)).toBe(3)
    expect(
      await h.count('agent_transcript', `kind = 'draft_created' and conversation_id = '${c.id}'`),
    ).toBe(3)
  })

  test('our own messages echoed back are duplicates; the owner typing takes over', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    const ourId = h.transport.sent[0]!.providerMessageId

    // The listener echoes our send.
    expect(
      (await h.inbound(v, ourId, h.transport.sent[0]!.text, at(MIN), { fromSelf: true })).status,
    ).toBe('duplicate')

    // An echo that arrives before the send committed (row still `sending`): same text.
    await h.inbound(v, 'v-1', 'open', at(H))
    await processAgentTurns(
      h.t.db,
      service,
      scriptedReader({ answers: [answer('status', 'open')] }),
      {
        now: at(H),
        config: RELAXED,
      },
    )
    const draft = (await h.conversation(v)).pendingMessage!
    await approveAgentDraft(h.t.db, owner, draft.id, {}, { now: at(H), config: RELAXED })
    await h.t.raw.execute(
      sql`update agent_outbox set status = 'sending', sending_at = ${at(H).toISOString()}::timestamptz where id = ${draft.id}`,
    )
    expect((await h.inbound(v, 'echo-early', draft.text, at(H), { fromSelf: true })).status).toBe(
      'duplicate',
    )
    expect(await h.count('agent_transcript', `kind = 'owner_message_external'`)).toBe(0)
    await h.t.raw.execute(
      sql`update agent_outbox set status = 'approved', sending_at = null where id = ${draft.id}`,
    )

    // The owner types on the phone: logged, and the agent stops (its pending draft too).
    const typed = await h.inbound(v, 'own-1', 'Hi, this is me', at(H + MIN), { fromSelf: true })
    expect(typed).toEqual({ status: 'recorded', conversationId: c.id })
    expect(
      (await h.inbound(v, 'own-1', 'Hi, this is me', at(H + MIN), { fromSelf: true })).status,
    ).toBe('duplicate')
    const after = await h.conversation(v)
    expect(after).toMatchObject({ controller: 'owner', status: 'active', pendingMessage: null })
    expect(
      await h.row(sql`select status, last_error from agent_outbox where id = ${draft.id}`),
    ).toEqual({ status: 'discarded', last_error: 'owner_typing' })
    const kinds = await h.kinds(c.id)
    expect(kinds.filter((k) => k === 'owner_message_external')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'taken_over')).toHaveLength(1)
    // The owner's message counts as an unanswered outbound one.
    expect(
      await h.row(
        sql`select author, text from agent_transcript where kind = 'owner_message_external'`,
      ),
    ).toEqual({ author: 'owner', text: 'Hi, this is me' })

    // Facts in a later venue message still count; the agent stays silent.
    await h.inbound(v, 'v-2', 'we have 7 a side', at(2 * H))
    expect(
      await processAgentTurns(
        h.t.db,
        service,
        scriptedReader({ answers: [answer('pitch_types', ['7'])] }),
        { now: at(2 * H), config: RELAXED },
      ),
    ).toMatchObject({ read: 1, replies: 0 })
    expect((await h.conversation(v)).pendingMessage).toBeNull()
  })

  test('messages from people the agent never contacted are not stored', async () => {
    const v = await h.seedVenue()
    expect((await h.inbound(v, 'x-1', 'private chat', NOW)).status).toBe('ignored')
    expect(await h.count('agent_transcript')).toBe(0)
    // A known contact without a conversation (looked up only) is ignored too.
    await h.t.raw.execute(sql`
      insert into agent_contacts (id, transport, phone, provider_user_id, lookup_status, looked_up_at)
      values (gen_random_uuid(), 'zalo_personal', ${v.phone}, ${v.uid}, 'found', now())`)
    expect((await h.inbound(v, 'x-2', 'private chat', NOW)).status).toBe('ignored')
    expect(await h.count('agent_transcript')).toBe(0)
  })

  test('a reader outage leaves the messages unread for the next run', async () => {
    const v = await h.seedVenue()
    await h.openerSent(v)
    await h.inbound(v, 'v-1', 'open', at(H))
    const down = scriptedReader()
    expect(await processAgentTurns(h.t.db, service, down, { now: at(H), config: RELAXED })).toEqual(
      {
        read: 0,
        replies: 0,
        handoffs: 0,
        failed: 1,
      },
    )
    expect(await h.count('agent_transcript', `kind = 'turn_read'`)).toBe(0)
    const up = scriptedReader({ answers: [answer('status', 'open')] })
    expect(
      await processAgentTurns(h.t.db, service, up, { now: at(H), config: RELAXED }),
    ).toMatchObject({
      read: 1,
    })
  })
})

describe('ADR 0028 jobs leave agent conversations alone', () => {
  test('processInquiryReplies ignores agent inquiries; dispatch skips their venues', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'yes still open, correct', at(H))
    expect((await h.conversation(v)).inquiryStatus).toBe('replied')
    await processInquiryReplies(h.t.db, service, rulesReplyInterpreter(), { now: at(H) })
    expect((await h.inquiry(c.inquiryId)).status).toBe('replied')

    // The task's hold ran out; the conversation is still open: no template goes out.
    const later = at(8 * DAY)
    const m = fakeMessenger({ idPrefix: 'adr28' })
    await dispatchInquiries(h.t.db, service, { messenger: m, now: later })
    expect(m.outbox.map((o) => o.to)).not.toContain(v.phone)
    expect(await h.count('venue_inquiries', `venue_id = '${v.id}'`)).toBe(1)
  })
})
