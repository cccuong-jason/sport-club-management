import type { ExternalChannelKind } from '@scm/contract'
import type {
  ChannelRegistry,
  ChannelResult,
  NotificationChannel,
  OutboundNotification,
} from './types'

/**
 * A channel for tests and local runs: records every message and answers with
 * scripted outcomes (default: success). `script` entries are consumed in order.
 */
export class FakeChannel implements NotificationChannel {
  readonly sent: OutboundNotification[] = []
  readonly configured = true
  private readonly script: Array<
    ChannelResult | ((m: OutboundNotification) => ChannelResult | Promise<ChannelResult>)
  > = []

  constructor(readonly kind: ExternalChannelKind) {}

  /** Queue outcomes for the next sends. */
  respond(
    ...outcomes: Array<
      ChannelResult | ((m: OutboundNotification) => ChannelResult | Promise<ChannelResult>)
    >
  ) {
    this.script.push(...outcomes)
    return this
  }

  async send(message: OutboundNotification): Promise<ChannelResult> {
    this.sent.push(message)
    const next = this.script.shift()
    if (!next) return { ok: true, providerMessageId: `fake-${this.sent.length}` }
    return typeof next === 'function' ? next(message) : next
  }
}

export function fakeChannels(): ChannelRegistry & Record<ExternalChannelKind, FakeChannel> {
  return {
    web_push: new FakeChannel('web_push'),
    mobile_push: new FakeChannel('mobile_push'),
    sms: new FakeChannel('sms'),
    email: new FakeChannel('email'),
  }
}
