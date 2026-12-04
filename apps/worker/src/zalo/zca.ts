import { ThreadType, Zalo } from 'zca-js'
import type { ZaloCredentials } from './credentials'
import type { ZcaIncoming, ZcaSession } from './transport'

/*
 * The real zca-js session (unofficial Zalo web API, MIT, pinned 2.3.0; ADR 0032). Logging is
 * off (the library would print request details), self messages are on (the owner writing
 * from the phone is a takeover), update checks are off (no calls home).
 */
export async function connectZca(creds: ZaloCredentials): Promise<ZcaSession> {
  const zalo = new Zalo({ selfListen: true, logging: false, checkUpdate: false })
  const api = await zalo.login({
    imei: creds.imei,
    cookie: creds.cookie as Parameters<Zalo['login']>[0]['cookie'],
    userAgent: creds.userAgent,
  })
  return {
    findUser: (phone) => api.findUser(phone),
    sendTypingEvent: (threadId) => api.sendTypingEvent(threadId, ThreadType.User),
    sendMessage: (text, threadId) => api.sendMessage(text, threadId, ThreadType.User),
    onMessage: (cb) => {
      api.listener.on('message', (m) => cb(m as unknown as ZcaIncoming))
    },
    onClosed: (cb) => {
      api.listener.on('closed', (code) => cb(Number(code)))
    },
    onError: (cb) => {
      api.listener.on('error', cb)
    },
    start: () => api.listener.start({ retryOnClose: true }),
    stop: () => api.listener.stop(),
  }
}
