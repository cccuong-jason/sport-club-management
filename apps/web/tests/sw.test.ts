import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

/*
 * The service worker (public/sw.js) in a sandbox: a fake `self` with listeners, a fake
 * fetch and fake notifications.
 */

const SOURCE = readFileSync(join(__dirname, '..', 'public', 'sw.js'), 'utf8')
const NID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
const CLUB = '0190a1b2-c3d4-7e5f-8a9b-000000000001'

type Listener = (event: unknown) => void

function load(opts: { render?: () => Promise<unknown> } = {}) {
  const listeners = new Map<string, Listener>()
  const calls: Array<{ path: string; body: unknown }> = []
  const shown: Array<{ title: string; options: Record<string, unknown> }> = []
  const windows: Array<{ url: string; focus: () => unknown }> = []
  const opened: string[] = []
  const fetch = vi.fn(async (path: string, init: { body: string }) => {
    calls.push({ path, body: JSON.parse(init.body) })
    if (path === '/api/push/render') {
      if (opts.render) return opts.render()
      return { ok: true, json: async () => ({ title: 'Brand', body: 'Hello' }) }
    }
    return { ok: true, status: 204 }
  })
  const self = {
    location: { hostname: 'app.example.test', origin: 'https://app.example.test' },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: vi.fn(),
    registration: {
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options })
      }),
    },
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (url: string) => opened.push(url)),
    },
  }
  runInNewContext(SOURCE, { self, fetch, URL, JSON, encodeURIComponent })

  async function dispatch(type: string, event: Record<string, unknown>) {
    let done: Promise<unknown> = Promise.resolve()
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => (done = p) })
    await done
  }
  const push = (payload: unknown) =>
    dispatch('push', {
      data:
        payload === undefined
          ? null
          : {
              json: () => {
                if (typeof payload === 'string') throw new SyntaxError('bad')
                return payload
              },
            },
    })
  return { self, calls, shown, windows, opened, dispatch, push, listeners }
}

const payload = (extra: Record<string, unknown> = {}) => ({
  v: 1,
  notificationId: NID,
  clubId: CLUB,
  category: 'matches',
  messageKey: 'matchVoided',
  params: { opponent: 'B', venue: 'V' },
  link: '/vi/matches/1',
  tag: `n:${NID}`,
  minimal: false,
  receipt: false,
  ...extra,
})

describe('service worker', () => {
  it('shows the rendered text and posts no receipt unless asked', async () => {
    const sw = load()
    await sw.push(payload())
    expect(sw.shown).toEqual([
      {
        title: 'Brand',
        options: {
          body: 'Hello',
          tag: `n:${NID}`,
          data: { link: '/vi/matches/1', notificationId: NID, clubId: CLUB },
        },
      },
    ])
    expect(sw.calls.map((c) => c.path)).toEqual(['/api/push/render'])
    expect(sw.calls[0]!.body).toEqual({
      messageKey: 'matchVoided',
      params: { opponent: 'B', venue: 'V' },
      minimal: false,
    })
  })

  it('posts a receipt after showing when the payload asks for one', async () => {
    const sw = load()
    await sw.push(payload({ receipt: true }))
    expect(sw.shown).toHaveLength(1)
    expect(sw.calls.map((c) => c.path)).toEqual([
      '/api/push/render',
      `/api/notifications/${NID}/receipt`,
    ])
    expect(sw.calls[1]!.body).toEqual({ clubId: CLUB })
  })

  it('posts no receipt for a notification without a club', async () => {
    const sw = load()
    await sw.push(payload({ receipt: true, clubId: null }))
    expect(sw.calls.map((c) => c.path)).toEqual(['/api/push/render'])
  })

  it('falls back to the host name when the text cannot be fetched', async () => {
    for (const render of [
      async () => ({ ok: false, json: async () => ({}) }),
      async () => {
        throw new TypeError('offline')
      },
      async () => ({ ok: true, json: async () => ({ title: 1 }) }),
      async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError('x')
        },
      }),
    ]) {
      const sw = load({ render })
      await sw.push(payload({ receipt: true }))
      expect(sw.shown[0]!.title).toBe('app.example.test')
      expect(sw.shown[0]!.options.body).toBe('')
      // The receipt still goes: the notification was shown.
      expect(sw.calls.at(-1)!.path).toBe(`/api/notifications/${NID}/receipt`)
    }
  })

  it('ignores empty, malformed and unknown payloads', async () => {
    for (const p of [undefined, 'not json', { v: 2, notificationId: NID }, { v: 1 }]) {
      const sw = load()
      await sw.push(p)
      expect(sw.shown).toEqual([])
      expect(sw.calls).toEqual([])
    }
  })

  it('opens same-origin links on click, focusing an open window', async () => {
    const sw = load()
    const close = vi.fn()
    await sw.dispatch('notificationclick', { notification: { close, data: { link: '/vi/x' } } })
    expect(close).toHaveBeenCalled()
    expect(sw.opened).toEqual(['https://app.example.test/vi/x'])

    const focus = vi.fn()
    sw.windows.push({ url: 'https://app.example.test/vi/x', focus })
    await sw.dispatch('notificationclick', { notification: { close, data: { link: '/vi/x' } } })
    expect(focus).toHaveBeenCalled()
    expect(sw.opened).toHaveLength(1)
  })

  it('never follows a link off the site', async () => {
    for (const link of ['https://evil.test/', '//evil.test/x', null, 42]) {
      const sw = load()
      await sw.dispatch('notificationclick', { notification: { close: vi.fn(), data: { link } } })
      expect(sw.opened).toEqual(['https://app.example.test/'])
    }
    const sw = load()
    await sw.dispatch('notificationclick', { notification: { close: vi.fn(), data: null } })
    expect(sw.opened).toEqual(['https://app.example.test/'])
  })

  it('takes control at once', async () => {
    const sw = load()
    sw.listeners.get('install')!({})
    expect(sw.self.skipWaiting).toHaveBeenCalled()
    await sw.dispatch('activate', {})
    expect(sw.self.clients.claim).toHaveBeenCalled()
  })
})
