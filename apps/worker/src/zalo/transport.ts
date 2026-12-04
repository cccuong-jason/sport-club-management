import type { TransportInbound, ZaloTransport } from '@scm/core'
import { classifyZaloError, closeNeedsPause } from './errors'

/*
 * The zalo_personal transport over zca-js (ADR 0032). `ZcaSession` is the narrow slice of
 * the zca-js API the agent uses; `zcaSession()` (zca.ts) adapts the real library to it and
 * tests drive it with recorded fixtures. Only 1:1 threads are read; group messages and
 * non-text messages are ignored. The listener reports a session taken over by another
 * login, so the runtime can pause the transport.
 */

export type ZcaIncoming = {
  /** 0 = user thread, 1 = group. */
  type: number
  threadId: string
  isSelf: boolean
  data: { msgId: string; content: unknown; ts: string }
}

export interface ZcaSession {
  findUser(phone: string): Promise<{ uid?: string | null } | null | undefined>
  sendTypingEvent(threadId: string): Promise<unknown>
  sendMessage(
    text: string,
    threadId: string,
  ): Promise<{ message: { msgId: number | string } | null }>
  onMessage(cb: (m: ZcaIncoming) => void): void
  onClosed(cb: (code: number) => void): void
  onError(cb: (e: unknown) => void): void
  start(): void
  stop(): void
}

/** "+84912345678" -> "84912345678" (the form findUser takes regardless of language). */
export function zaloPhone(e164: string): string {
  return e164.replace(/^\+/, '')
}

export function zcaTransport(session: ZcaSession): ZaloTransport {
  return {
    id: 'zalo_personal',
    async findUserByPhone(phone) {
      try {
        const user = await session.findUser(zaloPhone(phone))
        return user?.uid ? { providerUserId: String(user.uid) } : null
      } catch (e) {
        const err = classifyZaloError(e)
        if (err.kind === 'not_found') return null
        throw err
      }
    },
    async sendTyping(uid) {
      try {
        await session.sendTypingEvent(uid)
      } catch (e) {
        throw classifyZaloError(e)
      }
    },
    async sendText(uid, text) {
      let res
      try {
        res = await session.sendMessage(text, uid)
      } catch (e) {
        throw classifyZaloError(e)
      }
      const id = res.message?.msgId
      if (id === undefined || id === null || String(id) === '') {
        throw classifyZaloError(new Error('send_without_message_id'))
      }
      return { providerMessageId: String(id) }
    },
  }
}

/** One 1:1 text message as the agent's inbound shape; null for anything else. */
export function toInbound(m: ZcaIncoming): TransportInbound | null {
  if (m.type !== 0) return null
  if (typeof m.data.content !== 'string' || m.data.content.trim() === '') return null
  const ts = Number(m.data.ts)
  if (!m.data.msgId || !m.threadId || !Number.isFinite(ts) || ts <= 0) return null
  return {
    providerMessageId: String(m.data.msgId),
    providerUserId: m.threadId,
    fromSelf: m.isSelf,
    text: m.data.content.slice(0, 4_000),
    occurredAt: new Date(ts),
  }
}

export type ListenerHandlers = {
  onInbound(m: TransportInbound): Promise<void>
  /** Another login took the session (or the server kicked it): pause the transport. */
  onSessionLost(code: number): Promise<void>
  log(event: Record<string, unknown>): void
}

/**
 * Starts the listener. Inbound messages are handled one at a time in arrival order (a
 * failure is logged by name and the message is picked up again from the venue's next
 * message or by the owner); a lost session pauses the transport.
 */
export function startZcaListener(session: ZcaSession, h: ListenerHandlers) {
  let chain = Promise.resolve()
  session.onMessage((raw) => {
    const m = toInbound(raw)
    if (!m) return
    chain = chain
      .then(() => h.onInbound(m))
      .catch((e: unknown) =>
        h.log({ event: 'agent_inbound_failed', name: e instanceof Error ? e.name : 'unknown' }),
      )
  })
  session.onClosed((code) => {
    h.log({ event: 'zalo_listener_closed', code })
    if (closeNeedsPause(code)) {
      chain = chain
        .then(() => h.onSessionLost(code))
        .catch(() => h.log({ event: 'agent_pause_failed' }))
    }
  })
  session.onError((e) =>
    h.log({ event: 'zalo_listener_error', name: e instanceof Error ? e.name : 'unknown' }),
  )
  session.start()
  return {
    /** Resolves when every message received so far is handled. */
    drain: () => chain,
    stop: () => session.stop(),
  }
}
