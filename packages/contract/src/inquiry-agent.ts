import { z } from 'zod'
import { e164Phone, observationField } from './venue-ingest'
import { JsonValue, VenueSlug } from './venues'
import { InquiryStatus } from './venue-verification'

/*
 * Venue inquiry agent over a personal Zalo account (ADR 0032). The agent chats with venues
 * to verify their listing; the owner (the only operator) controls it through these
 * schemas. Codes and params only: the agent's message copy lives in its catalog
 * (packages/core/config/inquiry-agent-messages.*.json), labels in the web messages.
 */

const isoTime = z.iso.datetime({ offset: true })

// ---------------------------------------------------------------------------
// Enums (single source of truth; the database mirrors them as text + CHECK)

/** Transports the agent can chat over. One today: the owner's personal Zalo account. */
export const AgentTransport = z.enum(['zalo_personal'])
export type AgentTransport = z.infer<typeof AgentTransport>

/** draft_only: every message waits for the owner's approval. auto: sent within the caps. */
export const AgentMode = z.enum(['draft_only', 'auto'])
export type AgentMode = z.infer<typeof AgentMode>

/** Why the whole transport is paused. */
export const AgentPauseReason = z.enum([
  'owner',
  'blocked',
  'rate_limited',
  'auth_expired',
  'error_backoff',
])
export type AgentPauseReason = z.infer<typeof AgentPauseReason>

/**
 * Conversation lifecycle:
 * - active: the agent (or the owner, when taken over) is talking with the venue.
 * - needs_human: handed to the owner; the agent sends nothing until resumed.
 * - completed: every question is settled (or the venue is closed); answers recorded.
 * - opted_out: the venue asked not to be contacted (permanent, venue_contact_optouts).
 * - no_reply: the venue never answered within the inquiry's reply SLA.
 * - wrong_number: the number is not the venue's (or not on Zalo).
 * - closed: the owner closed it.
 */
export const AgentConversationStatus = z.enum([
  'active',
  'needs_human',
  'completed',
  'opted_out',
  'no_reply',
  'wrong_number',
  'closed',
])
export type AgentConversationStatus = z.infer<typeof AgentConversationStatus>

/** Who speaks for us in a conversation. */
export const AgentController = z.enum(['agent', 'owner'])
export type AgentController = z.infer<typeof AgentController>

/** What the agent asks about, in this order. */
export const AgentSlot = z.enum([
  'operating',
  'pitch_types',
  'prices',
  'opening_hours',
  'booking_contact',
])
export type AgentSlot = z.infer<typeof AgentSlot>

export const AgentSlotState = z.enum(['open', 'asked', 'answered', 'declined'])
export type AgentSlotState = z.infer<typeof AgentSlotState>

/** What a venue message means for the agent (one per read turn). */
export const AgentIntent = z.enum([
  'answer',
  'acknowledge',
  'later',
  'opt_out',
  'wrong_number',
  'who_are_you',
  'complaint',
  'sales_pitch',
  'money_or_deal',
  'question',
  'unclear',
])
export type AgentIntent = z.infer<typeof AgentIntent>

/** Why a conversation went to the owner. */
export const AgentHandoffReason = z.enum([
  'opt_out',
  'who_are_you',
  'complaint',
  'sales_pitch',
  'money_or_deal',
  'question',
  'unclear',
  'send_failed',
  'stale_without_answers',
])
export type AgentHandoffReason = z.infer<typeof AgentHandoffReason>

export const AgentOutboxStatus = z.enum([
  'draft',
  'approved',
  'sending',
  'sent',
  'failed',
  'discarded',
  'superseded',
])
export type AgentOutboxStatus = z.infer<typeof AgentOutboxStatus>

export const AgentAuthor = z.enum(['agent', 'owner'])
export type AgentAuthor = z.infer<typeof AgentAuthor>

/** What an outbound message is for (the template family, or the owner's own words). */
export const AgentMessagePurpose = z.enum([
  'opener',
  'question',
  'closing',
  'offscript',
  'opt_out_ack',
  'wrong_number_ack',
  'owner',
])
export type AgentMessagePurpose = z.infer<typeof AgentMessagePurpose>

export const AgentContactLookup = z.enum(['found', 'not_found'])
export type AgentContactLookup = z.infer<typeof AgentContactLookup>

/** Every entry of the append-only transcript. */
export const AgentTranscriptKind = z.enum([
  // messages
  'inbound_message',
  'outbound_message',
  'owner_message_external',
  // drafts
  'draft_created',
  'draft_edited',
  'draft_approved',
  'draft_discarded',
  'draft_superseded',
  // sending
  'send_blocked',
  'send_failed',
  // the agent's reading of venue messages
  'turn_read',
  // conversation control
  'conversation_started',
  'handoff',
  'taken_over',
  'resumed',
  'conversation_closed',
  'conversation_completed',
  'opted_out',
  // transport-wide control (no conversation)
  'mode_changed',
  'transport_paused',
  'transport_resumed',
  'warmup_set',
])
export type AgentTranscriptKind = z.infer<typeof AgentTranscriptKind>

/** Transcript kinds that belong to the whole transport, not to one conversation. */
export const TRANSPORT_TRANSCRIPT_KINDS = [
  'mode_changed',
  'transport_paused',
  'transport_resumed',
  'warmup_set',
] as const satisfies readonly AgentTranscriptKind[]

/** Why the safety gate held a message back. */
export const AgentSendBlock = z.enum([
  'kill_switch',
  'paused',
  'outside_send_window',
  'new_contacts_per_day',
  'new_contacts_per_hour',
  'messages_per_hour',
  'unanswered_limit',
  'do_not_contact',
  'min_gap',
  'not_before',
])
export type AgentSendBlock = z.infer<typeof AgentSendBlock>

// ---------------------------------------------------------------------------
// DTOs

export const AgentSlots = z.object(
  Object.fromEntries(AgentSlot.options.map((s) => [s, AgentSlotState])) as Record<
    AgentSlot,
    typeof AgentSlotState
  >,
)
export type AgentSlots = z.infer<typeof AgentSlots>

export const AgentSettings = z.object({
  transport: AgentTransport,
  mode: AgentMode,
  paused: z.boolean(),
  pauseReason: AgentPauseReason.nullable(),
  pausedAt: isoTime.nullable(),
  /** Null while paused means "until the owner resumes". */
  pausedUntil: isoTime.nullable(),
  consecutiveErrors: z.number().int().nonnegative(),
  /** Warm-up (lower caps for two weeks) counts from here; null = not started. */
  accountStartedAt: isoTime.nullable(),
  lastSentAt: isoTime.nullable(),
  /** INQUIRY_AGENT_KILL_SWITCH is set on the server: nothing is sent whatever the row says. */
  killSwitch: z.boolean(),
  /** Today's usage against the caps in force (warm-up included). */
  usage: z.object({
    newContactsToday: z.number().int().nonnegative(),
    newContactsLastHour: z.number().int().nonnegative(),
    messagesLastHour: z.number().int().nonnegative(),
    caps: z.object({
      newContactsPerDay: z.number().int().nonnegative(),
      newContactsPerHour: z.number().int().nonnegative(),
      messagesPerHour: z.number().int().nonnegative(),
    }),
    warmupDay: z.number().int().nonnegative().nullable(),
  }),
  updatedAt: isoTime,
})
export type AgentSettings = z.infer<typeof AgentSettings>

export const UpdateAgentSettingsInput = z
  .object({
    mode: AgentMode.optional(),
    /** Start (or restart) the warm-up schedule at this instant. */
    accountStartedAt: isoTime.optional(),
  })
  .refine((v) => v.mode !== undefined || v.accountStartedAt !== undefined, {
    message: 'Nothing to update',
    path: ['mode'],
  })
export type UpdateAgentSettingsInput = z.infer<typeof UpdateAgentSettingsInput>

export const AgentOutboxItem = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  author: AgentAuthor,
  purpose: AgentMessagePurpose,
  status: AgentOutboxStatus,
  text: z.string(),
  /** Catalog fragments that produced the text (null for the owner's own words). */
  fragments: z.array(z.string()).nullable(),
  catalogVersion: z.number().int().positive().nullable(),
  edited: z.boolean(),
  notBefore: isoTime.nullable(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  sentAt: isoTime.nullable(),
  createdAt: isoTime,
})
export type AgentOutboxItem = z.infer<typeof AgentOutboxItem>

export const AgentTranscriptEntry = z.object({
  id: z.uuid(),
  kind: AgentTranscriptKind,
  /** venue, agent, owner or system. */
  author: z.enum(['venue', 'agent', 'owner', 'system']),
  text: z.string().nullable(),
  actor: z.string(),
  payload: z.record(z.string(), JsonValue),
  occurredAt: isoTime,
})
export type AgentTranscriptEntry = z.infer<typeof AgentTranscriptEntry>

export const AgentConversation = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  venueSlug: VenueSlug,
  venueName: z.string(),
  inquiryId: z.uuid(),
  inquiryStatus: InquiryStatus,
  transport: AgentTransport,
  /** The venue's listed contact (public business contact, ADR 0015). */
  contactPhone: e164Phone,
  status: AgentConversationStatus,
  controller: AgentController,
  handoffReason: AgentHandoffReason.nullable(),
  slots: AgentSlots,
  questionTurns: z.number().int().nonnegative(),
  lastInboundAt: isoTime.nullable(),
  lastOutboundAt: isoTime.nullable(),
  pendingMessage: AgentOutboxItem.nullable(),
  createdAt: isoTime,
  updatedAt: isoTime,
})
export type AgentConversation = z.infer<typeof AgentConversation>

export const AgentConversationDetail = AgentConversation.extend({
  transcript: z.array(AgentTranscriptEntry),
  /** Observations recorded from this conversation and the messages that stated them. */
  facts: z.array(
    z.object({
      observationId: z.uuid(),
      field: observationField,
      value: JsonValue,
      transcriptIds: z.array(z.uuid()),
    }),
  ),
})
export type AgentConversationDetail = z.infer<typeof AgentConversationDetail>

export const AgentConversationQuery = z.object({
  status: AgentConversationStatus.optional(),
  /** Only conversations with a draft waiting for the owner. */
  pendingApproval: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  venueSlug: VenueSlug.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type AgentConversationQuery = z.infer<typeof AgentConversationQuery>

export const AgentConversationList = z.object({ items: z.array(AgentConversation) })

export const AgentConversationIdParams = z.object({ conversationId: z.uuid() })
export const AgentDraftIdParams = z.object({ draftId: z.uuid() })

/** Tab, line feed and carriage return are fine; other C0 controls and DEL are not. */
const isPlainText = (s: string) =>
  [...s].every((c) => {
    const n = c.codePointAt(0)!
    return (n >= 32 && n !== 127) || n === 9 || n === 10 || n === 13
  })

/** Owner-written text: plain, short, no control characters. */
const ownerText = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine(isPlainText, { message: 'Control characters are not allowed' })

export const ApproveDraftInput = z.object({
  /** Replaces the draft's text (recorded as an edit) before it is queued. */
  text: ownerText.optional(),
})
export type ApproveDraftInput = z.infer<typeof ApproveDraftInput>

export const OwnerMessageInput = z.object({ text: ownerText })
export type OwnerMessageInput = z.infer<typeof OwnerMessageInput>

/** Inbound message from the transport (the worker's listener; internal, typed in core). */
export const AgentInboundMessage = z.object({
  transport: AgentTransport,
  providerMessageId: z.string().trim().min(1).max(200),
  /** The transport's id of the other party (Zalo user id). */
  providerUserId: z.string().trim().min(1).max(200),
  /** Sent by the logged-in account itself (the owner typing on their phone). */
  fromSelf: z.boolean(),
  text: z.string().max(4000),
  occurredAt: isoTime,
})
export type AgentInboundMessage = z.infer<typeof AgentInboundMessage>
