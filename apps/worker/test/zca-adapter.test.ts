import { describe, expect, test, vi } from 'vitest'
import type { LoginQRCallback } from 'zca-js'

/*
 * The zca-js glue, with the library mocked: the session adapter (connectZca) and the QR
 * login. The real library needs a live Zalo account; its manual login is in ADR 0032.
 */

const state = vi.hoisted(() => ({
  options: [] as unknown[],
  logins: [] as unknown[],
  calls: [] as unknown[][],
  handlers: new Map<string, (...a: unknown[]) => void>(),
  started: [] as unknown[],
  stopped: 0,
}))

vi.mock('zca-js', () => {
  class Zalo {
    constructor(options: unknown) {
      state.options.push(options)
    }
    async login(creds: unknown) {
      state.logins.push(creds)
      return {
        findUser: async (phone: string) => (state.calls.push(['findUser', phone]), { uid: 'u1' }),
        sendTypingEvent: async (...a: unknown[]) => (
          state.calls.push(['typing', ...a]),
          { status: 0 }
        ),
        sendMessage: async (...a: unknown[]) => (
          state.calls.push(['send', ...a]),
          { message: { msgId: 42 }, attachment: [] }
        ),
        listener: {
          on: (event: string, cb: (...a: unknown[]) => void) => state.handlers.set(event, cb),
          start: (o: unknown) => state.started.push(o),
          stop: () => state.stopped++,
        },
      }
    }
    async loginQR(_opts: unknown, cb: LoginQRCallback) {
      const actions = { retry: vi.fn(), abort: vi.fn(), saveToFile: vi.fn(async () => {}) }
      state.calls.push(['loginQR', _opts])
      await cb({
        type: 0,
        data: {
          code: 'c',
          image: 'i',
          options: { enabledCheckOCR: false, enabledMultiLayer: false },
          token: 't',
        },
        actions,
      } as never)
      await cb({ type: 1, data: null, actions } as never)
      await cb({
        type: 2,
        data: { avatar: '', display_name: 'secret display name' },
        actions,
      } as never)
      await cb({ type: 3, data: { code: 'x' }, actions } as never)
      await cb({
        type: 4,
        data: {
          cookie: [{ key: 'k', value: 'secret-cookie' }],
          imei: 'secret-imei-0000',
          userAgent: 'secret-agent/1.0',
        },
        actions: null,
      } as never)
      state.calls.push([
        'actions',
        actions.saveToFile.mock.calls.length,
        actions.retry.mock.calls.length,
        actions.abort.mock.calls.length,
      ])
      return {}
    }
  }
  return {
    Zalo,
    ThreadType: { User: 0, Group: 1 },
    LoginQRCallbackEventType: {
      QRCodeGenerated: 0,
      QRCodeExpired: 1,
      QRCodeScanned: 2,
      QRCodeDeclined: 3,
      GotLoginInfo: 4,
    },
  }
})

const { connectZca } = await import('../src/zalo/zca')
const { loginToFile, outPath } = await import('../src/zalo-login')

describe('connectZca', () => {
  test('logs in quietly with self messages on, and maps every call to 1:1 threads', async () => {
    const creds = {
      imei: 'imei-0000-0000',
      cookie: [{ name: 'a', value: 'b' }],
      userAgent: 'Mozilla/5.0 test',
    }
    const s = await connectZca(creds)
    expect(state.options[0]).toEqual({ selfListen: true, logging: false, checkUpdate: false })
    expect(state.logins[0]).toEqual(creds)
    expect(await s.findUser('84900000001')).toEqual({ uid: 'u1' })
    await s.sendTypingEvent('u1')
    expect(await s.sendMessage('hi', 'u1')).toMatchObject({ message: { msgId: 42 } })
    expect(state.calls).toEqual([
      ['findUser', '84900000001'],
      ['typing', 'u1', 0],
      ['send', 'hi', 'u1', 0],
    ])
    const seen: unknown[] = []
    s.onMessage((m) => seen.push(['message', m.threadId]))
    s.onClosed((code) => seen.push(['closed', code]))
    s.onError((e) => seen.push(['error', e]))
    state.handlers.get('message')!({ threadId: 't1' })
    state.handlers.get('closed')!(3000, 'dup')
    state.handlers.get('error')!('boom')
    expect(seen).toEqual([
      ['message', 't1'],
      ['closed', 3000],
      ['error', 'boom'],
    ])
    s.start()
    s.stop()
    expect(state.started).toEqual([{ retryOnClose: true }])
    expect(state.stopped).toBe(1)
  })
})

describe('QR login', () => {
  test('saves the QR, retries an expired one, writes the session, never says a secret', async () => {
    state.calls.length = 0
    const lines: string[] = []
    const written: { path: string; data: unknown }[] = []
    const r = await loginToFile(
      '/secure/dir/session.json',
      (await import('zca-js')).Zalo.prototype as never,
      (l) => lines.push(l),
      (path, data) => written.push({ path, data }),
    )
    expect(r).toEqual({ saved: true })
    expect(state.calls[0]).toEqual(['loginQR', { qrPath: '/secure/dir/zalo-login-qr.png' }])
    expect(state.calls.at(-1)).toEqual(['actions', 1, 1, 1])
    expect(written).toEqual([
      {
        path: '/secure/dir/session.json',
        data: {
          imei: 'secret-imei-0000',
          cookie: [{ key: 'k', value: 'secret-cookie' }],
          userAgent: 'secret-agent/1.0',
        },
      },
    ])
    expect(lines).toHaveLength(5)
    expect(lines.join('\n')).not.toMatch(/secret/)
  })

  test('the output path: --out, then the configured file, then the default', () => {
    expect(outPath(['--out', '/a/b.json'], '/c.json')).toBe('/a/b.json')
    expect(outPath([], '/c.json')).toBe('/c.json')
    expect(outPath([], '')).toMatch(/\.data\/zalo-personal\.json$/)
    expect(outPath([], undefined)).toMatch(/\.data\/zalo-personal\.json$/)
  })
})
