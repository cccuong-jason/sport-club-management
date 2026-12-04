import { VerificationError } from '../venue-verification/domain/errors'
import type { SendResult, VenueMessenger } from '../venue-verification/messenger'
import { DEFAULT_INQUIRY_AGENT_CONFIG, agentTypingMs, type InquiryAgentConfig } from './domain'

/*
 * The personal Zalo transport behind the existing VenueMessenger interface (ADR 0032).
 * The transport port is what the worker's zca-js adapter implements; core only sees this
 * interface (and the fake below). Every error the transport raises is a TransportError
 * with a kind; anything else counts as transient.
 */

export type TransportErrorKind =
  'not_found' | 'blocked' | 'rate_limited' | 'auth_expired' | 'transient'

export class TransportError extends Error {
  constructor(
    readonly kind: TransportErrorKind,
    /** The provider's error code, for operators (never a secret). */
    readonly providerCode: string | null = null,
    message: string = kind,
  ) {
    super(message)
    this.name = 'TransportError'
  }
}

/** One message seen by the transport's listener. */
export type TransportInbound = {
  providerMessageId: string
  /** The other party of the 1:1 thread. */
  providerUserId: string
  /** Sent by the logged-in account itself (the owner on their phone). */
  fromSelf: boolean
  text: string
  occurredAt: Date
}

export interface ZaloTransport {
  readonly id: 'zalo_personal'
  /** The account behind a phone number, or null when the number has none. */
  findUserByPhone(phoneE164: string): Promise<{ providerUserId: string } | null>
  sendTyping(providerUserId: string): Promise<void>
  sendText(providerUserId: string, text: string): Promise<{ providerMessageId: string }>
}

/** Where phone -> account lookups are remembered (agent_contacts in production). */
export interface AgentContactDirectory {
  /** The remembered lookup, or null when there is none (or it is too old to trust). */
  lookup(phoneE164: string): Promise<{ providerUserId: string | null } | null>
  remember(phoneE164: string, providerUserId: string | null): Promise<void>
}

export type ZaloPersonalMessengerOptions = {
  transport: ZaloTransport
  contacts: AgentContactDirectory
  config?: InquiryAgentConfig
  /** Waits while "typing" (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Maps a transport error to the messenger's SendResult. */
export function transportFailure(e: unknown): Extract<SendResult, { ok: false }> {
  if (!(e instanceof TransportError)) {
    return { ok: false, reason: 'unavailable', providerCode: 'unknown' }
  }
  switch (e.kind) {
    case 'not_found':
      return { ok: false, reason: 'not_on_channel', providerCode: e.providerCode ?? 'not_found' }
    case 'blocked':
      return { ok: false, reason: 'rejected', providerCode: 'blocked' }
    case 'rate_limited':
    case 'auth_expired':
      return { ok: false, reason: 'unavailable', providerCode: e.kind }
    case 'transient':
      return { ok: false, reason: 'unavailable', providerCode: e.providerCode ?? 'transient' }
  }
}

/**
 * VenueMessenger over a personal Zalo account: free text only (`message.text`), `zalo`
 * channel only. The phone is resolved to an account once (remembered in the contact
 * directory); the typing indicator runs for a time proportional to the text; then the text
 * is sent. Template-only messages (claim codes) are refused with `messenger_not_configured`:
 * they would bypass the agent's caps.
 */
export function zaloPersonalMessenger(opts: ZaloPersonalMessengerOptions): VenueMessenger {
  const cfg = opts.config ?? DEFAULT_INQUIRY_AGENT_CONFIG
  const sleep = opts.sleep ?? realSleep
  return {
    id: 'zalo-personal',
    supports: (c) => c === 'zalo',
    async send(message): Promise<SendResult> {
      if (message.channel !== 'zalo') {
        throw new VerificationError(
          'messenger_not_configured',
          `No provider for ${message.channel}`,
        )
      }
      const text = message.text
      if (text === undefined || text.trim() === '') {
        throw new VerificationError(
          'messenger_not_configured',
          'The personal Zalo transport sends agent messages only',
        )
      }
      try {
        let known = await opts.contacts.lookup(message.to)
        if (!known) {
          const found = await opts.transport.findUserByPhone(message.to)
          known = { providerUserId: found?.providerUserId ?? null }
          await opts.contacts.remember(message.to, known.providerUserId)
        }
        if (!known.providerUserId) {
          return { ok: false, reason: 'not_on_channel', providerCode: 'not_found' }
        }
        await opts.transport.sendTyping(known.providerUserId)
        await sleep(agentTypingMs(text, message.trackingId, cfg))
        const sent = await opts.transport.sendText(known.providerUserId, text)
        return { ok: true, providerMessageId: sent.providerMessageId }
      } catch (e) {
        return transportFailure(e)
      }
    },
  }
}

export type FakeZaloTransport = ZaloTransport & {
  /** phone (E.164) -> account id; numbers not listed have no account. */
  readonly accounts: Map<string, string>
  readonly sent: { providerUserId: string; text: string; providerMessageId: string }[]
  readonly typing: string[]
  readonly lookups: string[]
  /** Makes the next call of `op` fail with this error (once). */
  failNext(op: 'find' | 'typing' | 'send', error: TransportError | Error): void
}

/** In-memory transport for tests and local runs. Message ids are `<prefix>-1`, `-2`, ... */
export function fakeZaloTransport(
  opts: { accounts?: Record<string, string>; idPrefix?: string } = {},
): FakeZaloTransport {
  const accounts = new Map(Object.entries(opts.accounts ?? {}))
  const prefix = opts.idPrefix ?? 'zmsg'
  const failures = new Map<string, Error>()
  let n = 0
  const maybeFail = (op: string) => {
    const e = failures.get(op)
    if (e) {
      failures.delete(op)
      throw e
    }
  }
  const t: FakeZaloTransport = {
    id: 'zalo_personal',
    accounts,
    sent: [],
    typing: [],
    lookups: [],
    failNext(op, error) {
      failures.set(op, error)
    },
    async findUserByPhone(phone) {
      t.lookups.push(phone)
      maybeFail('find')
      const id = accounts.get(phone)
      return id ? { providerUserId: id } : null
    },
    async sendTyping(id) {
      maybeFail('typing')
      t.typing.push(id)
    },
    async sendText(id, text) {
      maybeFail('send')
      const providerMessageId = `${prefix}-${++n}`
      t.sent.push({ providerUserId: id, text, providerMessageId })
      return { providerMessageId }
    },
  }
  return t
}

/** A contact directory in memory (tests of the messenger alone). */
export function memoryContactDirectory(): AgentContactDirectory & {
  readonly entries: Map<string, string | null>
} {
  const entries = new Map<string, string | null>()
  return {
    entries,
    lookup: async (phone) =>
      entries.has(phone) ? { providerUserId: entries.get(phone) ?? null } : null,
    remember: async (phone, id) => {
      entries.set(phone, id)
    },
  }
}
