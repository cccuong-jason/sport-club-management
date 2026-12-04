import type { InquiryOutcome, InquiryStatus } from '@scm/contract'
import { VerificationError } from './errors'

/*
 * Inquiry state machine. Every change of `venue_inquiries.status` goes through
 * nextInquiryStatus(); the repository records the transition as an event.
 *
 *   draft --send ok--> sent --reply--> replied --interpreted--> closed_confirmed
 *     |                 |   \--timeout--> no_reply --late reply--> replied
 *     |                 |                    \--operator outcome--> closed_confirmed | wrong_number
 *     \--bad number--> wrong_number <--interpreted / operator-- (sent, replied)
 *
 * wrong_number, closed_confirmed and cancelled are terminal: a reply to them is recorded as
 * an event and changes nothing. `cancel` (ADR 0032: the owner withdraws an agent
 * conversation before any answer was recorded) ends any non-terminal inquiry.
 */

export type ReplyVerdict = 'confirmed' | 'closed' | 'wrong_number' | 'unclear'

/** Why a send failed. `invalid_recipient` / `not_on_channel` mean the number is wrong. */
export type SendFailure = 'invalid_recipient' | 'not_on_channel' | 'rejected' | 'unavailable'

export type InquiryEvent =
  | { type: 'send_ok' }
  | { type: 'send_failed'; reason: SendFailure }
  | { type: 'reply' }
  | { type: 'timeout' }
  | { type: 'interpreted'; verdict: ReplyVerdict }
  | { type: 'outcome'; outcome: InquiryOutcome }
  | { type: 'cancel' }

export const ACTIVE_INQUIRY: readonly InquiryStatus[] = ['draft', 'sent']
export const TERMINAL_INQUIRY: readonly InquiryStatus[] = [
  'wrong_number',
  'closed_confirmed',
  'cancelled',
]

export const isActiveInquiry = (s: InquiryStatus) => ACTIVE_INQUIRY.includes(s)
export const isTerminalInquiry = (s: InquiryStatus) => TERMINAL_INQUIRY.includes(s)

/** Every allowed (from, to) pair, self-loops included. Tested against nextInquiryStatus. */
export const INQUIRY_TRANSITIONS: Record<InquiryStatus, readonly InquiryStatus[]> = {
  draft: ['draft', 'sent', 'wrong_number', 'cancelled'],
  sent: ['replied', 'no_reply', 'wrong_number', 'closed_confirmed', 'cancelled'],
  replied: ['replied', 'wrong_number', 'closed_confirmed', 'cancelled'],
  no_reply: ['replied', 'wrong_number', 'closed_confirmed', 'cancelled'],
  wrong_number: ['wrong_number'],
  closed_confirmed: ['closed_confirmed'],
  cancelled: ['cancelled'],
}

const wrongNumber = (r: SendFailure) => r === 'invalid_recipient' || r === 'not_on_channel'

const outcomeStatus = (o: InquiryOutcome): InquiryStatus =>
  o === 'answered' ? 'closed_confirmed' : o === 'wrong_number' ? 'wrong_number' : 'no_reply'

const verdictStatus = (v: ReplyVerdict): InquiryStatus =>
  v === 'wrong_number' ? 'wrong_number' : v === 'unclear' ? 'replied' : 'closed_confirmed'

/** The status after `event`, or null when the event is not allowed in `status`. */
export function tryNextInquiryStatus(
  status: InquiryStatus,
  event: InquiryEvent,
): InquiryStatus | null {
  if (event.type === 'cancel') return isTerminalInquiry(status) ? null : 'cancelled'
  switch (status) {
    case 'draft':
      if (event.type === 'send_ok') return 'sent'
      if (event.type === 'send_failed') return wrongNumber(event.reason) ? 'wrong_number' : 'draft'
      return null
    case 'sent':
      if (event.type === 'reply') return 'replied'
      if (event.type === 'timeout') return 'no_reply'
      if (event.type === 'outcome') return outcomeStatus(event.outcome)
      return null
    case 'replied':
      if (event.type === 'reply') return 'replied'
      if (event.type === 'interpreted') return verdictStatus(event.verdict)
      if (event.type === 'outcome' && event.outcome !== 'no_reply') {
        return outcomeStatus(event.outcome)
      }
      return null
    case 'no_reply':
      if (event.type === 'reply') return 'replied'
      if (event.type === 'outcome' && event.outcome !== 'no_reply') {
        return outcomeStatus(event.outcome)
      }
      return null
    case 'wrong_number':
    case 'closed_confirmed':
    case 'cancelled':
      return event.type === 'reply' ? status : null
  }
}

/** Like tryNextInquiryStatus, but refuses with `inquiry_invalid_transition`. */
export function nextInquiryStatus(status: InquiryStatus, event: InquiryEvent): InquiryStatus {
  const next = tryNextInquiryStatus(status, event)
  if (next === null) {
    throw new VerificationError(
      'inquiry_invalid_transition',
      `Inquiry in status ${status} does not accept ${event.type}`,
    )
  }
  return next
}
