/**
 * Owner controls, opt-out, off-script hand-offs, the sweep and the access rules of the
 * inquiry agent on PGlite (ADR 0032).
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  approveAgentDraft,
  closeAgentConversation,
  discardAgentDraft,
  getAgentConversation,
  getAgentSettings,
  listAgentConversations,
  processAgentTurns,
  queueOwnerMessage,
  resumeAgentConversation,
  rulesAgentReader,
  startAgentConversations,
  sweepAgentConversations,
  takeOverAgentConversation,
} from '../../src/inquiry-agent'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  createInquiry,
  dispatchInquiries,
  expireInquiries,
  fakeMessenger,
  planInquiryTasks,
  withVerificationWriter,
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

/** The error text including causes (drizzle wraps driver errors). */
async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (err) {
    const parts: string[] = []
    for (let e: unknown = err; e instanceof Error; e = e.cause) {
      parts.push(e.message)
      const code = (e as { problemCode?: string }).problemCode
      if (code) parts.push(code)
    }
    return parts.join(' | ')
  }
  throw new Error('expected a failure')
}

const turn = (now: Date, reader = rulesAgentReader()) =>
  processAgentTurns(h.t.db, service, reader, { now, config: RELAXED })

describe('opt-out', () => {
  test('is permanent: acknowledged once, then nothing reaches the venue again', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'STOP', at(H))
    expect(await turn(at(H))).toEqual({ read: 1, replies: 1, handoffs: 1, failed: 0 })

    const after = await h.conversation(v)
    expect(after).toMatchObject({
      status: 'opted_out',
      handoffReason: 'opt_out',
      inquiryStatus: 'cancelled',
      pendingMessage: { purpose: 'opt_out_ack', status: 'draft' },
    })
    expect(await h.rows(sql`select venue_id, phone, actor from venue_contact_optouts`)).toEqual([
      { venue_id: v.id, phone: v.phone, actor: 'service:agent-worker' },
    ])
    expect(await h.task(v.id)).toMatchObject({ status: 'done', outcome: 'not_applicable' })
    const kinds = await h.kinds(c.id)
    expect(kinds).toEqual(expect.arrayContaining(['opted_out', 'handoff']))

    // The acknowledgement is the one message allowed after the opt-out.
    await approveAgentDraft(
      h.t.db,
      owner,
      after.pendingMessage!.id,
      {},
      { now: at(H), config: RELAXED },
    )
    expect(await h.send(at(H + MIN))).toMatchObject({ sent: 1 })
    expect(h.transport.sent).toHaveLength(2)

    // Owner messages, resume, new conversations, the planner and ADR 0028 all refuse.
    expect(
      await failure(
        queueOwnerMessage(h.t.db, owner, c.id, { text: 'Sorry, one more' }, { now: at(2 * H) }),
      ),
    ).toMatch(/venue_do_not_contact|agent_conversation_not_open/)
    expect(await failure(resumeAgentConversation(h.t.db, owner, c.id, { now: at(2 * H) }))).toMatch(
      /agent_conversation_not_open/,
    )
    await planInquiryTasks(h.t.db, service, { now: at(40 * DAY) })
    expect(await h.count('verification_tasks', `venue_id = '${v.id}' and status = 'open'`)).toBe(0)
    await h.addTask(v.id)
    expect(
      await startAgentConversations(h.t.db, service, { now: at(40 * DAY), config: RELAXED }),
    ).toMatchObject({
      started: 0,
    })
    expect(await h.count('agent_conversations', `venue_id = '${v.id}'`)).toBe(1)
    const m = fakeMessenger({ idPrefix: 'adr28-optout' })
    await dispatchInquiries(h.t.db, service, { messenger: m, now: at(40 * DAY) })
    expect(m.outbox.map((o) => o.to)).not.toContain(v.phone)
    expect(
      await failure(
        createInquiry(
          h.t.db,
          owner,
          { venueSlug: v.slug, channel: 'zalo', templateId: 'venue_confirm_details', send: false },
          { messenger: m, now: at(40 * DAY) },
        ),
      ),
    ).toMatch(/venue_do_not_contact/)
    expect(h.transport.sent).toHaveLength(2)
  })

  test('an opt-out with answers closes the inquiry answered; queued messages are dropped', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'open', at(H))
    await turn(at(H), scriptedReader({ answers: [answer('status', 'open')] }))
    // The owner queued a message; then the venue opts out (read by the model).
    await queueOwnerMessage(
      h.t.db,
      owner,
      c.id,
      { text: 'One more question' },
      { now: at(H + MIN) },
    )
    await h.inbound(v, 'v-2', 'please do not write again', at(H + 2 * MIN))
    await turn(at(H + 3 * MIN), scriptedReader({ intent: 'opt_out' }))
    const after = await h.conversation(v)
    // The owner was in control: no automatic acknowledgement.
    expect(after).toMatchObject({
      status: 'opted_out',
      inquiryStatus: 'closed_confirmed',
      pendingMessage: null,
    })
    expect(await h.count('agent_outbox', `status = 'discarded' and author = 'owner'`)).toBe(1)
  })

  test('an approved message to a venue that opted out meanwhile is discarded by the sender', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'hi', at(MIN))
    await queueOwnerMessage(h.t.db, owner, c.id, { text: 'Hello' }, { now: at(2 * MIN) })
    const transcriptId = (
      await h.row<{ id: string }>(
        sql`select id from agent_transcript where provider_message_id = 'v-1'`,
      )
    ).id
    await h.t.raw.execute(sql`
      insert into venue_contact_optouts (venue_id, phone, transcript_id, actor)
      values (${v.id}, ${v.phone}, ${transcriptId}, 'operator:test')`)
    expect(await h.send(at(3 * MIN))).toMatchObject({ sent: 0 })
    expect(
      await h.row(sql`select status, last_error from agent_outbox where author = 'owner'`),
    ).toEqual({
      status: 'discarded',
      last_error: 'do_not_contact',
    })
  })
})

describe('off-script, hand-off and owner control', () => {
  test('who are you: a polite template, then the owner takes over, resumes and closes', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'who is this?', at(H))
    expect(await turn(at(H), scriptedReader({ intent: 'who_are_you' }))).toMatchObject({
      read: 1,
      replies: 1,
      handoffs: 1,
    })
    const handed = await h.conversation(v)
    expect(handed).toMatchObject({
      status: 'needs_human',
      handoffReason: 'who_are_you',
      pendingMessage: { purpose: 'offscript', status: 'draft' },
    })
    expect(handed.pendingMessage!.fragments).toEqual([
      expect.stringMatching(/^offscript\.who_are_you#0$/),
    ])

    // While handed off, facts still count and the agent stays silent.
    await h.inbound(v, 'v-2', 'we are open', at(H + MIN))
    expect(
      await turn(at(H + 2 * MIN), scriptedReader({ answers: [answer('status', 'open')] })),
    ).toMatchObject({ read: 1, replies: 0, handoffs: 0 })
    expect((await h.conversation(v)).slots.operating).toBe('answered')

    // Take over: the agent's draft is dropped; idempotent.
    const taken = await takeOverAgentConversation(h.t.db, owner, c.id, { now: at(2 * H) })
    expect(taken).toMatchObject({
      status: 'active',
      controller: 'owner',
      handoffReason: null,
      pendingMessage: null,
    })
    await takeOverAgentConversation(h.t.db, owner, c.id, { now: at(2 * H) })
    expect((await h.kinds(c.id)).filter((k) => k === 'taken_over')).toHaveLength(1)

    // Resume: the agent talks again.
    expect(await resumeAgentConversation(h.t.db, owner, c.id, { now: at(3 * H) })).toMatchObject({
      status: 'active',
      controller: 'agent',
    })
    await resumeAgentConversation(h.t.db, owner, c.id, { now: at(3 * H) })
    expect((await h.kinds(c.id)).filter((k) => k === 'resumed')).toHaveLength(1)

    // Close with an answer: the inquiry is confirmed; a closed conversation refuses actions.
    expect(await closeAgentConversation(h.t.db, owner, c.id, { now: at(4 * H) })).toMatchObject({
      status: 'closed',
      inquiryStatus: 'closed_confirmed',
    })
    expect(await h.task(v.id)).toMatchObject({ status: 'done', outcome: 'answered' })
    for (const call of [
      () => closeAgentConversation(h.t.db, owner, c.id, { now: at(5 * H) }),
      () => takeOverAgentConversation(h.t.db, owner, c.id, { now: at(5 * H) }),
      () => resumeAgentConversation(h.t.db, owner, c.id, { now: at(5 * H) }),
    ]) {
      expect(await failure(call())).toMatch(/agent_conversation_not_open/)
    }
    // Later venue messages are logged, not read.
    await h.inbound(v, 'v-3', 'hello?', at(6 * H))
    expect(await turn(at(6 * H), scriptedReader())).toMatchObject({ read: 0, failed: 0 })
    expect(
      await h.count('agent_transcript', `kind = 'turn_read' and payload->>'skipped' = 'closed'`),
    ).toBe(1)
  })

  test('an unclear reply goes to the owner; closing without answers cancels the inquiry', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'hmm', at(H))
    expect(await turn(at(H))).toMatchObject({ read: 1, replies: 0, handoffs: 1 })
    expect(await h.conversation(v)).toMatchObject({
      status: 'needs_human',
      handoffReason: 'unclear',
    })
    expect(await closeAgentConversation(h.t.db, owner, c.id, { now: at(2 * H) })).toMatchObject({
      status: 'closed',
      inquiryStatus: 'cancelled',
    })
    expect(await h.task(v.id)).toMatchObject({ status: 'done', outcome: 'not_applicable' })
    expect(await h.inquiry(c.inquiryId)).toMatchObject({ status: 'cancelled' })
  })

  test('the venue says it is the wrong number: an apology and the inquiry ends', async () => {
    const v = await h.seedVenue()
    await h.openerSent(v)
    await h.inbound(v, 'v-1', 'wrong number', at(H))
    await turn(at(H), scriptedReader({ intent: 'wrong_number' }))
    expect(await h.conversation(v)).toMatchObject({
      status: 'wrong_number',
      inquiryStatus: 'wrong_number',
      pendingMessage: { purpose: 'wrong_number_ack' },
    })
    // The owner cannot write to a number that is not the venue's.
    const c = await h.conversation(v)
    expect(
      await failure(queueOwnerMessage(h.t.db, owner, c.id, { text: 'Sorry!' }, { now: at(H) })),
    ).toMatch(/agent_conversation_not_open/)
  })

  test('discarding the opener closes the conversation and cancels its inquiry', async () => {
    const v = await h.seedVenue()
    await h.addTask(v.id)
    await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED })
    const c = await h.conversation(v)
    const d = await discardAgentDraft(h.t.db, owner, c.pendingMessage!.id, { now: at(MIN) })
    expect(d).toMatchObject({ status: 'discarded' })
    expect(await h.conversation(v)).toMatchObject({ status: 'closed', inquiryStatus: 'cancelled' })
    expect(await h.inquiry(c.inquiryId)).toMatchObject({ status: 'cancelled' })
    expect(
      await failure(discardAgentDraft(h.t.db, owner, c.pendingMessage!.id, { now: at(MIN) })),
    ).toMatch(/agent_draft_not_pending/)
    expect(
      await failure(approveAgentDraft(h.t.db, owner, c.pendingMessage!.id, {}, { now: at(MIN) })),
    ).toMatch(/agent_draft_not_pending/)
    // The owner said "not now": the venue is asked again only after the cooldown.
    await h.addTask(v.id)
    expect(
      await startAgentConversations(h.t.db, service, { now: at(DAY), config: RELAXED }),
    ).toMatchObject({ started: 0 })
    const cooldownDays = DEFAULT_VENUE_VERIFICATION_CONFIG.inquiry.cooldownDays
    expect(
      await startAgentConversations(h.t.db, service, {
        now: at((cooldownDays + 1) * DAY),
        config: RELAXED,
      }),
    ).toMatchObject({ started: 1 })
  })

  test('owner messages replace a pending draft and refuse while one is being sent', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await h.inbound(v, 'v-1', 'open', at(H))
    await turn(at(H), scriptedReader({ answers: [answer('status', 'open')] }))
    const draft = (await h.conversation(v)).pendingMessage!
    const mine = await queueOwnerMessage(
      h.t.db,
      owner,
      c.id,
      { text: 'Thanks! Prices?' },
      { now: at(H + MIN) },
    )
    expect(mine).toMatchObject({
      author: 'owner',
      purpose: 'owner',
      status: 'approved',
      fragments: null,
    })
    expect(await h.row(sql`select status from agent_outbox where id = ${draft.id}`)).toEqual({
      status: 'superseded',
    })
    expect((await h.conversation(v)).controller).toBe('owner')
    await h.t.raw.execute(
      sql`update agent_outbox set status = 'sending', sending_at = now() where id = ${mine.id}`,
    )
    expect(
      await failure(
        queueOwnerMessage(h.t.db, owner, c.id, { text: 'More' }, { now: at(H + 2 * MIN) }),
      ),
    ).toMatch(/agent_draft_not_pending/)
  })
})

describe('the sweep', () => {
  test('no reply within the SLA ends the conversation as no_reply', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    await expireInquiries(h.t.db, service, { now: at(4 * DAY) })
    expect((await h.inquiry(c.inquiryId)).status).toBe('no_reply')
    expect(await sweepAgentConversations(h.t.db, service, { now: at(4 * DAY) })).toMatchObject({
      noReply: 1,
    })
    expect((await h.conversation(v)).status).toBe('no_reply')
    // A late reply reopens it.
    await h.inbound(v, 'v-1', 'sorry, yes we are open', at(5 * DAY))
    expect(
      await turn(at(5 * DAY), scriptedReader({ answers: [answer('status', 'open')] })),
    ).toMatchObject({
      read: 1,
      replies: 1,
    })
    expect(await h.conversation(v)).toMatchObject({ status: 'active', inquiryStatus: 'replied' })
  })

  test('a venue that stops answering: completed with answers, handed off without', async () => {
    const a = await h.seedVenue()
    const ca = await h.openerSent(a)
    await h.inbound(a, 'a-1', 'open', at(H))
    await turn(at(H), scriptedReader({ answers: [answer('status', 'open')] }))
    await approveAgentDraft(
      h.t.db,
      owner,
      (await h.conversation(a)).pendingMessage!.id,
      {},
      { now: at(H), config: RELAXED },
    )
    await h.send(at(H + MIN))

    const b = await h.seedVenue()
    const cb = await h.openerSent(b, at(2 * H))
    await h.inbound(b, 'b-1', 'ok', at(3 * H))
    await turn(at(3 * H)) // a bare acknowledgement: no reply, no answer
    // Make b's last message older than our last one (the venue went quiet after us).
    await h.t.raw.execute(
      sql`update agent_conversations set last_outbound_at = ${at(4 * H).toISOString()}::timestamptz where id = ${cb.id}`,
    )

    expect(await sweepAgentConversations(h.t.db, service, { now: at(H + 47 * H) })).toMatchObject({
      stale: 0,
    })
    expect(await sweepAgentConversations(h.t.db, service, { now: at(60 * H) })).toMatchObject({
      stale: 2,
    })
    expect(await h.conversation(a)).toMatchObject({
      status: 'completed',
      inquiryStatus: 'closed_confirmed',
    })
    expect(await h.conversation(b)).toMatchObject({
      status: 'needs_human',
      handoffReason: 'stale_without_answers',
    })
    expect(await h.kinds(ca.id)).toContain('conversation_completed')
  })
})

describe('owner reads and settings', () => {
  test('list filters, detail, settings usage', async () => {
    await getAgentSettings(h.t.db, owner, { now: NOW })
    const a = await h.seedVenue()
    const b = await h.seedVenue()
    await h.openerSent(a)
    await h.addTask(b.id)
    await startAgentConversations(h.t.db, service, { now: at(MIN), config: RELAXED })

    const all = await listAgentConversations(h.t.db, owner, {})
    expect(all.map((c) => c.venueSlug).sort()).toEqual([a.slug, b.slug].sort())
    expect(
      (await listAgentConversations(h.t.db, owner, { pendingApproval: true })).map(
        (c) => c.venueSlug,
      ),
    ).toEqual([b.slug])
    expect(
      (await listAgentConversations(h.t.db, owner, { pendingApproval: false })).map(
        (c) => c.venueSlug,
      ),
    ).toEqual([a.slug])
    expect(await listAgentConversations(h.t.db, owner, { status: 'completed' })).toEqual([])
    expect(await listAgentConversations(h.t.db, owner, { limit: 1 })).toHaveLength(1)
    expect(
      (await listAgentConversations(h.t.db, owner, { venueSlug: a.slug }))[0]!.inquiryStatus,
    ).toBe('sent')

    const detail = await getAgentConversation(
      h.t.db,
      owner,
      all.find((c) => c.venueSlug === a.slug)!.id,
    )
    expect(detail.transcript.map((e) => e.kind)).toEqual([
      'conversation_started',
      'draft_created',
      'draft_approved',
      'outbound_message',
    ])
    expect(detail.transcript[3]).toMatchObject({ author: 'agent', actor: 'service:agent-worker' })
    expect(detail.facts).toEqual([])
    expect(
      await failure(getAgentConversation(h.t.db, owner, '01890000-0000-7000-8000-000000000000')),
    ).toMatch(/not found/i)
    expect(await failure(getAgentConversation(h.t.db, owner, 'nope'))).toBeTruthy()

    const s = await getAgentSettings(h.t.db, owner, { now: at(2 * MIN), config: RELAXED })
    expect(s).toMatchObject({
      transport: 'zalo_personal',
      mode: 'draft_only',
      paused: false,
      killSwitch: false,
      usage: { newContactsToday: 1, newContactsLastHour: 1, messagesLastHour: 1, warmupDay: null },
    })
    // The next local day starts the count again.
    expect(
      (await getAgentSettings(h.t.db, owner, { now: new Date('2026-12-07T17:00:00Z') })).usage
        .newContactsToday,
    ).toBe(0)
  })
})

describe('access rules', () => {
  const TABLES = [
    'agent_settings',
    'agent_contacts',
    'agent_conversations',
    'agent_outbox',
    'agent_transcript',
    'agent_fact_evidence',
    'venue_contact_optouts',
  ]

  test('scm_app can neither read nor write the agent tables', async () => {
    for (const table of TABLES) {
      expect(
        await failure(
          h.t.db.transaction(async (tx) => {
            await tx.execute(sql`set local role scm_app`)
            await tx.execute(sql.raw(`select count(*) from ${table}`))
          }),
        ),
      ).toMatch(/permission denied/)
      expect(
        await failure(
          h.t.db.transaction(async (tx) => {
            await tx.execute(sql`set local role scm_app`)
            await tx.execute(sql.raw(`delete from ${table}`))
          }),
        ),
      ).toMatch(/permission denied/)
    }
  })

  test('transcript, evidence and opt-outs are append-only; nothing is deleted', async () => {
    const v = await h.seedVenue()
    await h.openerSent(v)
    for (const stmt of [
      'update agent_transcript set text = null',
      'delete from agent_transcript',
      'update agent_fact_evidence set transcript_id = transcript_id',
      'delete from agent_fact_evidence',
      'update venue_contact_optouts set actor = actor',
      'delete from venue_contact_optouts',
      'delete from agent_outbox',
      'delete from agent_conversations',
      'delete from agent_settings',
      'delete from agent_contacts',
    ]) {
      expect(
        await failure(
          withVerificationWriter(h.t.db, service, async (tx) => {
            await tx.execute(sql.raw(stmt))
          }),
        ),
        stmt,
      ).toMatch(/permission denied/)
    }
  })

  test('constraints back the rules', async () => {
    const v = await h.seedVenue()
    const c = await h.openerSent(v)
    // One open conversation per venue.
    expect(
      await failure(
        h.t.raw.execute(sql`
          insert into agent_conversations (id, venue_id, inquiry_id, transport, contact_phone, status, controller, slots, ask_counts, question_turns, opener, catalog_version, created_by)
          select gen_random_uuid(), venue_id, inquiry_id, transport, contact_phone, 'active', 'agent', slots, ask_counts, 0, 'first', 1, 'x'
          from agent_conversations where id = ${c.id}`),
      ),
    ).toMatch(/duplicate key|unique/)
    // A sent message needs a provider id; a closed conversation an end time.
    expect(
      await failure(
        h.t.raw.execute(
          sql`update agent_outbox set provider_message_id = null where status = 'sent'`,
        ),
      ),
    ).toMatch(/agent_outbox_sent_ck/)
    expect(
      await failure(
        h.t.raw.execute(sql`update agent_conversations set status = 'closed' where id = ${c.id}`),
      ),
    ).toMatch(/agent_conversations_ended_ck/)
    // Transport-wide entries carry no conversation; message entries carry text.
    await h.t.raw.execute(sql`
      insert into agent_transcript (id, transport, kind, author, actor, occurred_at)
      values (gen_random_uuid(), 'zalo_personal', 'mode_changed', 'owner', 'x', now())`)
    expect(
      await failure(
        h.t.raw.execute(sql`
          insert into agent_transcript (id, transport, conversation_id, kind, author, actor, occurred_at)
          values (gen_random_uuid(), 'zalo_personal', ${c.id}, 'mode_changed', 'owner', 'x', now())`),
      ),
    ).toMatch(/agent_transcript_scope_ck/)
  })
})
