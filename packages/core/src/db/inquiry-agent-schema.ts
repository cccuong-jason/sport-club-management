import {
  AgentAuthor,
  AgentContactLookup,
  AgentController,
  AgentConversationStatus,
  AgentHandoffReason,
  AgentMessagePurpose,
  AgentMode,
  AgentOutboxStatus,
  AgentPauseReason,
  AgentTranscriptKind,
  AgentTransport,
  TRANSPORT_TRANSCRIPT_KINDS,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { uuidv7 } from './uuidv7'
import { observations, venues } from './venue-schema'
import { venueInquiries } from './venue-verification-schema'

/*
 * Venue inquiry agent over a personal Zalo account (ADR 0032). Global venue data like
 * venue-verification-schema.ts: no club_id; only scm_venue_writer may touch these tables.
 *
 * - agent_settings: one row per transport (mode, pause/kill switch, backoff, warm-up).
 * - agent_contacts: phone -> transport user id, and when we first messaged it (caps).
 * - agent_conversations: current state of each conversation (a projection of the transcript).
 * - agent_outbox: drafts and queued messages (one pending per conversation).
 * - agent_transcript: append-only audit log of every message and control action.
 * - agent_fact_evidence: append-only link observation -> the venue message(s) that stated it.
 * - venue_contact_optouts: append-only, permanent "do not contact" list.
 *
 * Enumerations are text + CHECK built from the contract's Zod enums; keys are UUIDv7.
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const tstz = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => tstz('created_at').notNull().defaultNow()
const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** `column in ('a', 'b')` from a Zod enum or a list. */
const oneOf = (col: AnyPgColumn, e: { options: readonly string[] } | readonly string[]): SQL => {
  const options = 'options' in e ? e.options : e
  return sql`${col} in (${sql.raw(options.map((o) => `'${o}'`).join(', '))})`
}

const E164 = `'^\\+[1-9][0-9]{7,14}$'`

/** Conversation statuses in which the agent or the owner is still talking (one per venue). */
export const OPEN_CONVERSATION_STATUSES = ['active', 'needs_human'] as const
/** Outbox statuses that still wait to be sent (one per conversation). */
export const PENDING_OUTBOX_STATUSES = ['draft', 'approved', 'sending'] as const

export const agentSettings = pgTable(
  'agent_settings',
  {
    transport: text('transport').primaryKey(),
    mode: text('mode').notNull().default('draft_only'),
    paused: boolean('paused').notNull().default(false),
    pauseReason: text('pause_reason'),
    pausedAt: tstz('paused_at'),
    /** Automatic pauses (rate limit, error backoff) end here; null = until resumed. */
    pausedUntil: tstz('paused_until'),
    consecutiveErrors: smallint('consecutive_errors').notNull().default(0),
    /** Rate-limit pauses in a row (backoff exponent); reset by a successful send. */
    rateLimitStrikes: smallint('rate_limit_strikes').notNull().default(0),
    /** Warm-up schedule origin; null = not started (the first send starts it). */
    accountStartedAt: tstz('account_started_at'),
    lastSentAt: tstz('last_sent_at'),
    updatedBy: text('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('agent_settings_transport_ck', oneOf(t.transport, AgentTransport)),
    check('agent_settings_mode_ck', oneOf(t.mode, AgentMode)),
    check(
      'agent_settings_pause_ck',
      sql`(${t.pauseReason} is null or ${oneOf(t.pauseReason, AgentPauseReason)})
        and (not ${t.paused} or (${t.pauseReason} is not null and ${t.pausedAt} is not null))`,
    ),
    check(
      'agent_settings_counters_ck',
      sql`${t.consecutiveErrors} >= 0 and ${t.rateLimitStrikes} >= 0`,
    ),
  ],
)

export const agentContacts = pgTable(
  'agent_contacts',
  {
    id: id(),
    transport: text('transport').notNull(),
    /** The venue's listed contact (E.164). */
    phone: text('phone').notNull(),
    /** The transport's id of that phone's account (Zalo uid); null when not found. */
    providerUserId: text('provider_user_id'),
    lookupStatus: text('lookup_status').notNull(),
    lookedUpAt: tstz('looked_up_at').notNull(),
    /** First message we ever sent to this contact (new-contact caps). */
    firstContactedAt: tstz('first_contacted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agent_contacts_phone_key').on(t.transport, t.phone),
    uniqueIndex('agent_contacts_provider_user_key')
      .on(t.transport, t.providerUserId)
      .where(sql`${t.providerUserId} is not null`),
    index('agent_contacts_first_contacted_idx')
      .on(t.transport, t.firstContactedAt)
      .where(sql`${t.firstContactedAt} is not null`),
    check('agent_contacts_transport_ck', oneOf(t.transport, AgentTransport)),
    check('agent_contacts_phone_ck', sql`${t.phone} ~ ${sql.raw(E164)}`),
    check('agent_contacts_lookup_ck', oneOf(t.lookupStatus, AgentContactLookup)),
    check(
      'agent_contacts_found_ck',
      sql`(${t.lookupStatus} = 'found') = (${t.providerUserId} is not null)`,
    ),
  ],
)

export const agentConversations = pgTable(
  'agent_conversations',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    /** The inquiry this conversation works (ADR 0028 lifecycle, SLA and retries). */
    inquiryId: uuid('inquiry_id')
      .notNull()
      .references(() => venueInquiries.id, { onDelete: 'restrict' }),
    transport: text('transport').notNull(),
    /** The venue's listed contact the conversation is with (the inquiry's recipient). */
    contactPhone: text('contact_phone').notNull(),
    status: text('status').notNull().default('active'),
    controller: text('controller').notNull().default('agent'),
    handoffReason: text('handoff_reason'),
    /** { operating: 'open' | 'asked' | 'answered' | 'declined', ... } (AgentSlots). */
    slots: jsonb('slots').notNull(),
    /** How many times each slot was asked: { operating: 1, ... }. */
    askCounts: jsonb('ask_counts').notNull().default({}),
    questionTurns: smallint('question_turns').notNull().default(0),
    /** first: a new contact; followup: the venue already had an unanswered opener. */
    opener: text('opener').notNull(),
    catalogVersion: smallint('catalog_version').notNull(),
    lastInboundAt: tstz('last_inbound_at'),
    lastOutboundAt: tstz('last_outbound_at'),
    endedAt: tstz('ended_at'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agent_conversations_inquiry_key').on(t.inquiryId),
    uniqueIndex('agent_conversations_open_key')
      .on(t.venueId)
      .where(sql`${t.status} in ('active', 'needs_human')`),
    index('agent_conversations_contact_idx').on(t.contactPhone, t.createdAt),
    index('agent_conversations_status_idx').on(t.status, t.updatedAt),
    check('agent_conversations_transport_ck', oneOf(t.transport, AgentTransport)),
    check('agent_conversations_status_ck', oneOf(t.status, AgentConversationStatus)),
    check('agent_conversations_controller_ck', oneOf(t.controller, AgentController)),
    check(
      'agent_conversations_handoff_ck',
      sql`(${t.handoffReason} is null or ${oneOf(t.handoffReason, AgentHandoffReason)})
        and (${t.status} <> 'needs_human' or ${t.handoffReason} is not null)`,
    ),
    check('agent_conversations_phone_ck', sql`${t.contactPhone} ~ ${sql.raw(E164)}`),
    check('agent_conversations_opener_ck', sql`${t.opener} in ('first', 'followup')`),
    check(
      'agent_conversations_json_ck',
      sql`jsonb_typeof(${t.slots}) = 'object' and jsonb_typeof(${t.askCounts}) = 'object'`,
    ),
    check(
      'agent_conversations_counters_ck',
      sql`${t.questionTurns} >= 0 and ${t.catalogVersion} >= 1`,
    ),
    check(
      'agent_conversations_ended_ck',
      sql`(${t.status} in ('active', 'needs_human')) = (${t.endedAt} is null)`,
    ),
  ],
)

export const agentOutbox = pgTable(
  'agent_outbox',
  {
    id: id(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => agentConversations.id, { onDelete: 'restrict' }),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    author: text('author').notNull(),
    purpose: text('purpose').notNull(),
    status: text('status').notNull(),
    /** The exact text that is (or was) sent. */
    text: text('text').notNull(),
    /** Catalog fragment keys with their variant, e.g. ["greeting.first#1", "ask.operating#0"]. */
    fragments: jsonb('fragments'),
    catalogVersion: smallint('catalog_version'),
    /** Agent-proposed text before the owner edited it (null when never edited). */
    originalText: text('original_text'),
    /** Earliest send time (human-like reaction delay); set when approved. */
    notBefore: tstz('not_before'),
    /** Typing indicator time before the text goes out. */
    typingMs: integer('typing_ms').notNull(),
    approvedBy: text('approved_by'),
    approvedAt: tstz('approved_at'),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    sendingAt: tstz('sending_at'),
    sentAt: tstz('sent_at'),
    providerMessageId: text('provider_message_id'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agent_outbox_pending_key')
      .on(t.conversationId)
      .where(sql`${t.status} in ('draft', 'approved', 'sending')`),
    index('agent_outbox_due_idx')
      .on(t.notBefore)
      .where(sql`${t.status} = 'approved'`),
    index('agent_outbox_sending_idx')
      .on(t.sendingAt)
      .where(sql`${t.status} = 'sending'`),
    index('agent_outbox_conversation_idx').on(t.conversationId, t.createdAt),
    check('agent_outbox_author_ck', oneOf(t.author, AgentAuthor)),
    check('agent_outbox_purpose_ck', oneOf(t.purpose, AgentMessagePurpose)),
    check('agent_outbox_status_ck', oneOf(t.status, AgentOutboxStatus)),
    check('agent_outbox_text_ck', sql`char_length(${t.text}) between 1 and 2000`),
    check(
      'agent_outbox_owner_ck',
      sql`(${t.author} = 'owner') = (${t.purpose} = 'owner')
        and (${t.author} = 'agent' or (${t.fragments} is null and ${t.catalogVersion} is null))`,
    ),
    check(
      'agent_outbox_approved_ck',
      sql`${t.status} in ('draft', 'discarded', 'superseded')
        or (${t.approvedAt} is not null and ${t.notBefore} is not null)`,
    ),
    check(
      'agent_outbox_sent_ck',
      sql`${t.status} <> 'sent' or (${t.sentAt} is not null and ${t.providerMessageId} is not null)`,
    ),
    check('agent_outbox_sending_ck', sql`${t.status} <> 'sending' or ${t.sendingAt} is not null`),
    check(
      'agent_outbox_counters_ck',
      sql`${t.attempts} >= 0 and ${t.typingMs} between 0 and 60000`,
    ),
  ],
)

/** Append-only: every message and control action. Never updated or deleted. */
export const agentTranscript = pgTable(
  'agent_transcript',
  {
    id: id(),
    transport: text('transport').notNull(),
    /** Null only for transport-wide kinds (mode, pause, resume, warm-up). */
    conversationId: uuid('conversation_id').references(() => agentConversations.id, {
      onDelete: 'restrict',
    }),
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    /** venue, agent, owner or system. */
    author: text('author').notNull(),
    /** Message text (messages only). */
    text: text('text'),
    providerMessageId: text('provider_message_id'),
    outboxId: uuid('outbox_id').references(() => agentOutbox.id, { onDelete: 'restrict' }),
    /** Codes and params (reading, block reason, fragments); never a secret. */
    payload: jsonb('payload').notNull().default({}),
    /** `service:<id>` or `operator:<id>`. */
    actor: text('actor').notNull(),
    /** Replays (inbound message, reading, send result) are recorded once. */
    idempotencyKey: text('idempotency_key'),
    occurredAt: tstz('occurred_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('agent_transcript_idempotency_key')
      .on(t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('agent_transcript_conversation_idx')
      .on(t.conversationId, t.occurredAt)
      .where(sql`${t.conversationId} is not null`),
    index('agent_transcript_venue_idx')
      .on(t.venueId, t.occurredAt)
      .where(sql`${t.venueId} is not null`),
    index('agent_transcript_kind_idx').on(t.kind, t.occurredAt),
    check('agent_transcript_transport_ck', oneOf(t.transport, AgentTransport)),
    check('agent_transcript_kind_ck', oneOf(t.kind, AgentTranscriptKind)),
    check('agent_transcript_author_ck', sql`${t.author} in ('venue', 'agent', 'owner', 'system')`),
    check(
      'agent_transcript_scope_ck',
      sql`(${oneOf(t.kind, TRANSPORT_TRANSCRIPT_KINDS)}) = (${t.conversationId} is null)
        and (${t.conversationId} is null) = (${t.venueId} is null)`,
    ),
    check(
      'agent_transcript_message_ck',
      sql`${t.kind} not in ('inbound_message', 'outbound_message', 'owner_message_external')
        or (${t.text} is not null and ${t.providerMessageId} is not null)`,
    ),
  ],
)

/** Append-only: which venue message(s) stated an observation. */
export const agentFactEvidence = pgTable(
  'agent_fact_evidence',
  {
    observationId: uuid('observation_id')
      .notNull()
      .references(() => observations.id, { onDelete: 'restrict' }),
    transcriptId: uuid('transcript_id')
      .notNull()
      .references(() => agentTranscript.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.observationId, t.transcriptId] }),
    index('agent_fact_evidence_transcript_idx').on(t.transcriptId),
  ],
)

/** Append-only and permanent: venues that asked not to be contacted. */
export const venueContactOptouts = pgTable(
  'venue_contact_optouts',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'restrict' }),
    /** The contact that asked (E.164). */
    phone: text('phone').notNull(),
    /** The venue message where they asked (null when an operator recorded it). */
    transcriptId: uuid('transcript_id').references(() => agentTranscript.id, {
      onDelete: 'restrict',
    }),
    actor: text('actor').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('venue_contact_optouts_phone_idx').on(t.phone),
    check('venue_contact_optouts_phone_ck', sql`${t.phone} ~ ${sql.raw(E164)}`),
  ],
)

/** Global (not club-owned) tables of this domain; scm_venue_writer only. */
export const INQUIRY_AGENT_TABLES = [
  'agent_settings',
  'agent_contacts',
  'agent_conversations',
  'agent_outbox',
  'agent_transcript',
  'agent_fact_evidence',
  'venue_contact_optouts',
] as const

/** Append-only tables: INSERT and SELECT only, no UPDATE or DELETE policy. */
export const APPEND_ONLY_AGENT_TABLES = [
  'agent_transcript',
  'agent_fact_evidence',
  'venue_contact_optouts',
] as const
