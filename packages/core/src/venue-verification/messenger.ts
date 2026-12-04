import type { MessageChannel } from '@scm/contract'
import { VerificationError } from './domain/errors'
import type { SendFailure } from './domain/inquiry-state'
import { templateKey } from './domain/templates'

/*
 * How the platform sends a templated message to a venue's listed Zalo or phone number.
 * Production: Zalo ZNS (template messages to a phone number). Tests: the fake below.
 * Messages carry a template id + version + params, never rendered text: the text is the
 * provider's approved template (ZNS) or the messages catalog (SMS, later).
 */

export type OutboundMessage = {
  channel: MessageChannel
  /** E.164 recipient. */
  to: string
  templateId: string
  templateVersion: number
  params: Record<string, string | number>
  /** Our id for this send (inquiry id, claim code event): the provider's tracking id. */
  trackingId: string
  /**
   * The rendered text, for free-text transports (the inquiry agent's personal Zalo, ADR
   * 0032). Template transports (ZNS) ignore it and send the approved template.
   */
  text?: string
}

export type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; reason: SendFailure; providerCode?: string }

export interface VenueMessenger {
  readonly id: string
  supports(channel: MessageChannel): boolean
  /** Throws VerificationError('messenger_not_configured') when keys are missing. */
  send(message: OutboundMessage): Promise<SendResult>
}

/** No provider configured: every send refuses with a clear code. */
export const unconfiguredMessenger: VenueMessenger = {
  id: 'none',
  supports: () => false,
  send: async () => {
    throw new VerificationError('messenger_not_configured', 'No messaging provider is configured')
  },
}

export type FakeMessenger = VenueMessenger & {
  /** Every message handed to send(), in order (tests read claim codes from here). */
  readonly outbox: OutboundMessage[]
  /** Decides the result of the next sends (default: ok). */
  respond: (m: OutboundMessage) => SendResult | Promise<SendResult>
}

/**
 * In-memory messenger for tests and local runs. Provider ids are `<idPrefix>-1`,
 * `<idPrefix>-2`, ... (prefix `fake` by default; give each instance its own prefix when
 * several share one database, since provider ids are unique per channel).
 */
export function fakeMessenger(
  opts: { channels?: MessageChannel[]; respond?: FakeMessenger['respond']; idPrefix?: string } = {},
): FakeMessenger {
  const channels = opts.channels ?? ['zalo', 'sms']
  const prefix = opts.idPrefix ?? 'fake'
  let n = 0
  const m: FakeMessenger = {
    id: 'fake',
    outbox: [],
    respond: opts.respond ?? (() => ({ ok: true, providerMessageId: `${prefix}-${++n}` })),
    supports: (c) => channels.includes(c),
    async send(message) {
      m.outbox.push(message)
      return m.respond(message)
    },
  }
  return m
}

export type ZaloZnsConfig = {
  accessToken: string | undefined
  /** `<templateId>@v<version>` -> ZNS template id (approved in the Zalo console). */
  templates: Record<string, string>
  endpoint?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

export const ZNS_ENDPOINT = 'https://business.openapi.zalo.me/message/template'

/**
 * Zalo ZNS: template messages to a phone number (`zalo` channel only). Without an access
 * token every send refuses with `messenger_not_configured`; a template without a ZNS
 * mapping refuses the same way. HTTP or network failures are `unavailable`; a provider
 * error code is `rejected` (code kept for operators). The token is never logged.
 */
export function zaloZnsMessenger(cfg: ZaloZnsConfig): VenueMessenger {
  const doFetch = cfg.fetch ?? fetch
  return {
    id: 'zalo-zns',
    supports: (c) => c === 'zalo',
    async send(message) {
      if (!cfg.accessToken) {
        throw new VerificationError('messenger_not_configured', 'ZALO_ZNS_ACCESS_TOKEN is not set')
      }
      if (message.channel !== 'zalo') {
        throw new VerificationError(
          'messenger_not_configured',
          `No provider for ${message.channel}`,
        )
      }
      const key = templateKey(message.templateId, message.templateVersion)
      const templateId = cfg.templates[key]
      if (!templateId) {
        throw new VerificationError('messenger_not_configured', `No ZNS template for ${key}`)
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 10_000)
      try {
        const res = await doFetch(cfg.endpoint ?? ZNS_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json', access_token: cfg.accessToken },
          body: JSON.stringify({
            phone: message.to.replace(/^\+/, ''),
            template_id: templateId,
            template_data: message.params,
            tracking_id: message.trackingId,
          }),
          signal: controller.signal,
        })
        if (!res.ok) return { ok: false, reason: 'unavailable', providerCode: `http_${res.status}` }
        const body = (await res.json().catch(() => null)) as {
          error?: unknown
          data?: { msg_id?: unknown }
        } | null
        if (body && body.error === 0 && typeof body.data?.msg_id === 'string') {
          return { ok: true, providerMessageId: body.data.msg_id }
        }
        return { ok: false, reason: 'rejected', providerCode: String(body?.error ?? 'malformed') }
      } catch {
        return { ok: false, reason: 'unavailable', providerCode: 'network' }
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

/** Routes each channel to the first messenger that supports it. */
export function routeMessengers(...list: VenueMessenger[]): VenueMessenger {
  return {
    id: list.map((m) => m.id).join('+') || 'none',
    supports: (c) => list.some((m) => m.supports(c)),
    send(message) {
      const m = list.find((x) => x.supports(message.channel)) ?? unconfiguredMessenger
      return m.send(message)
    },
  }
}

/**
 * The messenger from the environment: Zalo ZNS when ZALO_ZNS_ACCESS_TOKEN is set (template
 * ids from ZALO_ZNS_TEMPLATES, `key=id` pairs separated by commas). SMS has no adapter yet.
 */
export function messengerFromEnv(
  env: Record<string, string | undefined>,
  opts: { fetch?: typeof fetch } = {},
): { messenger: VenueMessenger; configured: string[] } {
  const token = env.ZALO_ZNS_ACCESS_TOKEN?.trim()
  if (!token) return { messenger: unconfiguredMessenger, configured: [] }
  const templates: Record<string, string> = {}
  for (const pair of (env.ZALO_ZNS_TEMPLATES ?? '').split(',')) {
    const [k, v] = pair.split('=').map((s) => s?.trim())
    if (k && v) templates[k] = v
  }
  return {
    messenger: zaloZnsMessenger({ accessToken: token, templates, fetch: opts.fetch }),
    configured: ['zalo'],
  }
}
