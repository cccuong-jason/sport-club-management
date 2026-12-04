import { readFileSync } from 'node:fs'
import type { ZcaIncoming, ZcaSession } from '../src/zalo/transport'

export const zcaFixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/zca/${name}`, import.meta.url), 'utf8')) as T

type Behaviour = {
  findUser?: (phone: string) => Promise<{ uid?: string | null } | null | undefined>
  sendMessage?: (
    text: string,
    threadId: string,
  ) => Promise<{ message: { msgId: number | string } | null }>
  sendTypingEvent?: (threadId: string) => Promise<unknown>
}

/** A ZcaSession driven by fixtures: records calls, lets tests emit listener events. */
export function fakeZcaSession(b: Behaviour = {}) {
  const calls: { op: string; args: string[] }[] = []
  const handlers = {
    message: [] as ((m: ZcaIncoming) => void)[],
    closed: [] as ((code: number) => void)[],
    error: [] as ((e: unknown) => void)[],
  }
  let started = 0
  let stopped = 0
  let nextId = 7_300_000_000_100
  const session: ZcaSession = {
    async findUser(phone) {
      calls.push({ op: 'findUser', args: [phone] })
      return b.findUser ? b.findUser(phone) : { uid: `uid-${phone}` }
    },
    async sendTypingEvent(threadId) {
      calls.push({ op: 'typing', args: [threadId] })
      return b.sendTypingEvent ? b.sendTypingEvent(threadId) : { status: 0 }
    },
    async sendMessage(text, threadId) {
      calls.push({ op: 'send', args: [threadId, text] })
      return b.sendMessage ? b.sendMessage(text, threadId) : { message: { msgId: nextId++ } }
    },
    onMessage: (cb) => void handlers.message.push(cb),
    onClosed: (cb) => void handlers.closed.push(cb),
    onError: (cb) => void handlers.error.push(cb),
    start: () => void started++,
    stop: () => void stopped++,
  }
  return {
    session,
    calls,
    sent: () =>
      calls.filter((c) => c.op === 'send').map((c) => ({ uid: c.args[0]!, text: c.args[1]! })),
    emit: (m: ZcaIncoming) => handlers.message.forEach((h) => h(m)),
    close: (code: number) => handlers.closed.forEach((h) => h(code)),
    error: (e: unknown) => handlers.error.forEach((h) => h(e)),
    get started() {
      return started
    },
    get stopped() {
      return stopped
    },
  }
}
