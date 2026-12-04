import type { InquiryTemplateId, MessageChannel, ObservationField } from '@scm/contract'
import { VerificationError } from './errors'

/*
 * Versioned message templates. Only ids, versions, message keys and param names live in
 * code: the text is in apps/web/src/messages ({vi,en}.json, key = messageKey) and, for
 * Zalo, in the provider's approved ZNS template mapped by `templateKey()`. A new wording
 * is a new version; inquiries keep the version they were sent with.
 */

/** Params an inquiry template may use; each one has a value in `inquiryParams`. */
export type InquiryParam = 'venueName'

export type TemplateVersion = {
  messageKey: string
  params: readonly InquiryParam[]
  /** Facts the question asks about (guides reply interpretation). */
  asks: readonly ObservationField[]
  channels: readonly MessageChannel[]
}

type TemplateDef = { current: number; versions: Record<number, TemplateVersion> }

export const INQUIRY_TEMPLATES: Record<InquiryTemplateId, TemplateDef> = {
  venue_confirm_details: {
    current: 1,
    versions: {
      1: {
        messageKey: 'VenueInquiry.confirmDetails.v1',
        params: ['venueName'],
        asks: ['status', 'price', 'opening_hours', 'pitch_types'],
        channels: ['zalo', 'sms'],
      },
    },
  },
  venue_confirm_status: {
    current: 1,
    versions: {
      1: {
        messageKey: 'VenueInquiry.confirmStatus.v1',
        params: ['venueName'],
        asks: ['status'],
        channels: ['zalo', 'sms'],
      },
    },
  },
  // Inquiry agent (ADR 0032): a multi-turn conversation over the owner's personal Zalo. The
  // version is the agent catalog's version; the text sent is in the agent's transcript, and
  // this message key only describes the inquiry for operators.
  venue_agent_conversation: {
    current: 1,
    versions: {
      1: {
        messageKey: 'VenueInquiry.agentConversation.v1',
        params: ['venueName'],
        asks: ['status', 'pitch_types', 'price', 'opening_hours', 'phone'],
        channels: ['zalo'],
      },
    },
  },
}

/** The one-time claim code message (not an inquiry). */
export const CLAIM_CODE_TEMPLATE = {
  id: 'venue_claim_code',
  version: 1,
  messageKey: 'VenueClaim.codeMessage.v1',
  params: ['venueName', 'code', 'minutes'],
} as const

/** `<id>@v<version>`: how provider template mappings (ZNS ids) are keyed. */
export const templateKey = (id: string, version: number) => `${id}@v${version}`

export function inquiryTemplate(id: InquiryTemplateId, version?: number) {
  const def = INQUIRY_TEMPLATES[id]
  const v = version ?? def.current
  const t = def.versions[v]
  if (!t) throw new Error(`Unknown template version ${templateKey(id, v)}`)
  return { id, version: v, ...t }
}

/** Template params for a venue. Values are data (names), never sentences. */
export function inquiryParams(
  id: InquiryTemplateId,
  venue: { name: string },
  version?: number,
): Record<string, string> {
  const t = inquiryTemplate(id, version)
  const values: Record<InquiryParam, string> = { venueName: venue.name.slice(0, 300) }
  return Object.fromEntries(t.params.map((p) => [p, values[p]]))
}

export function assertTemplateChannel(
  id: InquiryTemplateId,
  channel: MessageChannel,
  version?: number,
) {
  const t = inquiryTemplate(id, version)
  if (!t.channels.includes(channel)) {
    throw new VerificationError('template_not_for_channel', `${id} cannot be sent on ${channel}`)
  }
  return t
}
