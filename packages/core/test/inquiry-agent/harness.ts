/**
 * Shared setup of the inquiry agent integration tests (ADR 0032): one PGlite database per
 * test file with the real migrations, grants and RLS; `reset()` empties the agent and
 * inquiry tables between tests (as the superuser), so every test starts with no tasks, no
 * conversations and a fresh draft_only transport row.
 */
import type { AgentConversation, AgentIntent, AgentSlot, VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { expect } from 'vitest'
import {
  DEFAULT_INQUIRY_AGENT_CONFIG,
  agentContactDirectory,
  approveAgentDraft,
  fakeZaloTransport,
  listAgentConversations,
  recordAgentInboundMessage,
  sendDueAgentMessages,
  startAgentConversations,
  zaloPersonalMessenger,
  type AgentReadContext,
  type AgentReader,
  type FakeZaloTransport,
  type InquiryAgentConfig,
} from '../../src/inquiry-agent'
import { ingestCandidate, type VenueActor } from '../../src/venue-truth'
import type { InterpretedAnswer } from '../../src/venue-verification/domain/interpretation'
import type { VenueMessenger } from '../../src/venue-verification/messenger'
import { createTestDb, firstRow, type TestDb } from '../helpers/db'

/** Monday 7 December 2026, 10:00 in Ho Chi Minh City. */
export const NOW = new Date('2026-12-07T03:00:00Z')
export const MIN = 60_000
export const H = 60 * MIN
export const DAY = 24 * H
export const at = (ms: number, base: Date = NOW) => new Date(base.getTime() + ms)

export const service: VenueActor = { kind: 'service', id: 'agent-worker' }
export const owner: VenueActor = { kind: 'operator', id: 'owner' }

/**
 * No warm-up, no gaps, no delays: for tests about the conversation, not the pacing.
 * The send window and the unanswered limit stay as they are.
 */
export const RELAXED: InquiryAgentConfig = {
  ...DEFAULT_INQUIRY_AGENT_CONFIG,
  warmup: { days: 0, steps: [] },
  delays: {
    ...DEFAULT_INQUIRY_AGENT_CONFIG.delays,
    replyMinSec: 0,
    replyMaxSec: 0,
    openerSpreadMin: 0,
    minGapBetweenSendsSec: 0,
    minGapNewContactsMin: 0,
  },
}

export type Venue = { id: string; slug: string; phone: string; uid: string; name: string }

export type ScriptedReader = AgentReader & { contexts: AgentReadContext[] }

export type Reading = {
  intent?: AgentIntent
  answers?: InterpretedAnswer[]
  declined?: AgentSlot[]
}

/** A reader answering from a script, one reading per call; an empty script throws. */
export function scriptedReader(...script: Reading[]): ScriptedReader {
  const contexts: AgentReadContext[] = []
  return {
    id: 'test-reader',
    contexts,
    async read(ctx) {
      contexts.push(ctx)
      const next = script.shift()
      if (!next) throw new Error('reader outage')
      return {
        intent: next.intent ?? 'answer',
        answers: next.answers ?? [],
        declined: next.declined ?? [],
        reader: 'test-reader',
      }
    },
  }
}

export const answer = (field: InterpretedAnswer['field'], value: unknown): InterpretedAnswer => ({
  field,
  value,
  confidence: 0.9,
})

export type Harness = Awaited<ReturnType<typeof createHarness>>

export async function createHarness() {
  const t: TestDb = await createTestDb()
  let seq = 0
  let transport: FakeZaloTransport = fakeZaloTransport({ idPrefix: 'z0' })
  let messenger: VenueMessenger = makeMessenger(transport)

  function makeMessenger(tr: FakeZaloTransport): VenueMessenger {
    return zaloPersonalMessenger({
      transport: tr,
      contacts: agentContactDirectory(t.db, service),
      sleep: async () => {},
    })
  }

  const h = {
    t,
    get transport() {
      return transport
    },
    get messenger() {
      return messenger
    },
    close: () => t.close(),

    async reset() {
      await t.raw.execute(sql`
        truncate agent_fact_evidence, agent_transcript, agent_outbox, agent_conversations,
          agent_contacts, venue_contact_optouts, agent_settings, venue_inquiries,
          verification_tasks cascade`)
      await t.raw.execute(
        sql`insert into agent_settings (transport, mode) values ('zalo_personal', 'draft_only')`,
      )
      transport = fakeZaloTransport({ idPrefix: `z${++seq}` })
      messenger = makeMessenger(transport)
    },

    /** A venue with a name, a location and a phone; on Zalo unless `account` is false. */
    async seedVenue(opts: { account?: boolean } = {}): Promise<Venue> {
      const n = ++seq
      const phone = `+8490${String(1_000_000 + n).slice(-7)}`
      const observedAt = at(-10 * DAY).toISOString()
      const meta = {
        source: 'osm' as const,
        sourceRef: `node/${700_000 + n}`,
        observedAt,
        fetchedAt: observedAt,
        evidenceKey: null,
        extractor: null,
        extractorConfidence: null,
      }
      const name = `Agent Arena ${n} Kappa${n}`
      const observations: VenueCandidate['observations'] = [
        { ...meta, field: 'name', value: name },
        {
          ...meta,
          field: 'location',
          value: { lat: 11 + n * 0.05, lng: 107 + n * 0.05, accuracyM: 10 },
        },
        { ...meta, field: 'phone', value: phone },
      ]
      const r = await ingestCandidate(
        t.db,
        { kind: 'service', id: 'crawler' },
        { source: 'osm', sourceRef: meta.sourceRef, fetchedAt: observedAt, observations },
        { now: new Date(observedAt) },
      )
      expect(r.outcome).toBe('created')
      const uid = `uid-${n}`
      if (opts.account !== false) transport.accounts.set(phone, uid)
      return { id: r.venueId!, slug: r.slug!, phone, uid, name }
    },

    async addTask(venueId: string, priority = 0.9) {
      const r = await t.raw.execute(sql`
        insert into verification_tasks (venue_id, kind, scope, priority, created_by)
        values (${venueId}, 'zalo_inquiry', '', ${priority}, 'operator:test') returning id`)
      return firstRow<{ id: string }>(r).id
    },

    async count(table: string, where = 'true') {
      const r = await t.raw.execute(
        sql.raw(`select count(*)::int as n from ${table} where ${where}`),
      )
      return firstRow<{ n: number }>(r).n
    },

    async row<T>(query: ReturnType<typeof sql>) {
      return firstRow<T>(await t.raw.execute(query))
    },

    async rows<T>(query: ReturnType<typeof sql>) {
      return (await t.raw.execute(query)).rows as T[]
    },

    async conversation(v: Venue): Promise<AgentConversation> {
      const [c] = await listAgentConversations(t.db, owner, { venueSlug: v.slug, limit: 1 })
      expect(c, `conversation of ${v.slug}`).toBeDefined()
      return c!
    },

    inquiry(id: string) {
      return h.row<{
        status: string
        sent_at: Date | null
        closed_at: Date | null
        template_id: string
      }>(sql`select status, sent_at, closed_at, template_id from venue_inquiries where id = ${id}`)
    },

    task(venueId: string) {
      return h.row<{ id: string; status: string; outcome: string | null }>(
        sql`select id, status, outcome from verification_tasks
            where venue_id = ${venueId} order by created_at desc limit 1`,
      )
    },

    kinds(conversationId: string) {
      return h
        .rows<{ kind: string }>(
          sql`select kind from agent_transcript where conversation_id = ${conversationId}
              order by occurred_at, id`,
        )
        .then((r) => r.map((x) => x.kind))
    },

    send(now: Date, config: InquiryAgentConfig = RELAXED, extra: { killSwitch?: boolean } = {}) {
      return sendDueAgentMessages(t.db, service, messenger, { now, config, ...extra })
    },

    async inbound(
      v: Venue,
      id: string,
      text: string,
      occurredAt: Date,
      opts: { fromSelf?: boolean; now?: Date } = {},
    ) {
      return recordAgentInboundMessage(
        t.db,
        service,
        {
          transport: 'zalo_personal',
          providerMessageId: id,
          providerUserId: v.uid,
          fromSelf: opts.fromSelf ?? false,
          text,
          occurredAt: occurredAt.toISOString(),
        },
        { now: opts.now ?? occurredAt },
      )
    },

    /** Task, start, approve and send the opener (relaxed pacing). Returns the conversation. */
    async openerSent(v: Venue, now: Date = NOW, config: InquiryAgentConfig = RELAXED) {
      await h.addTask(v.id)
      const started = await startAgentConversations(t.db, service, { now, config, limit: 1 })
      expect(started.started).toBe(1)
      const c = await h.conversation(v)
      await approveAgentDraft(t.db, owner, c.pendingMessage!.id, {}, { now, config })
      expect(await h.send(now, config)).toMatchObject({ sent: 1 })
      return h.conversation(v)
    },
  }
  return h
}
