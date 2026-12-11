import { describe, expect, it } from 'vitest'
import handler from '../src/index'
import {
  DEFAULT_MAX_BODY_BYTES,
  needsPrivateCaching,
  proxy,
  stripHopByHop,
  upstreamHeaders,
  type Env,
} from '../src/proxy'

const SITE = 'https://scm-web.owner.workers.dev'
const API = 'https://scm-api.owner.workers.dev'

type Call = { url: string; init: RequestInit; body: Uint8Array | null }

/** A fake Workers VPC binding: records each call (body read in full) and answers with `reply`. */
function fakeOrigin(
  reply: (call: Call) => Response | Promise<Response> = () => new Response('ok'),
) {
  const calls: Call[] = []
  return {
    calls,
    async fetch(url: string, init: RequestInit): Promise<Response> {
      const body =
        init.body == null ? null : new Uint8Array(await new Response(init.body).arrayBuffer())
      const call = { url, init, body }
      calls.push(call)
      return reply(call)
    },
  }
}

function env(origin: Env['ORIGIN'], target = 'web', max?: string): Env {
  return { ORIGIN: origin, TARGET: target, ...(max ? { MAX_BODY_BYTES: max } : {}) }
}

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(enc.encode(chunk))
      c.close()
    },
  })
}

describe('upstream request', () => {
  it('keeps the public host in the URL (the Host header) and forwards host and proto', async () => {
    const origin = fakeOrigin()
    await proxy(new Request(`${SITE}/vi/san?q=1`, { headers: { cookie: 's=1' } }), env(origin))
    const { url, init } = origin.calls[0]!
    expect(url).toBe('http://scm-web.owner.workers.dev/vi/san?q=1')
    const h = new Headers(init.headers)
    expect(h.get('x-forwarded-host')).toBe('scm-web.owner.workers.dev')
    expect(h.get('x-forwarded-proto')).toBe('https')
    expect(h.get('cookie')).toBe('s=1')
    expect(init.redirect).toBe('manual')
    expect(init.method).toBe('GET')
    expect(init.body).toBeNull()
  })

  it('replaces forged forwarding headers with the address Cloudflare saw', () => {
    const req = new Request(`${API}/health`, {
      headers: {
        'x-forwarded-for': '6.6.6.6',
        'x-real-ip': '6.6.6.6',
        forwarded: 'for=6.6.6.6',
        'x-forwarded-host': 'evil.example',
        'cf-connecting-ip': '203.0.113.7',
      },
    })
    const h = upstreamHeaders(req, 'scm-api.owner.workers.dev')
    expect(h.get('x-forwarded-for')).toBe('203.0.113.7')
    expect(h.get('x-real-ip')).toBe('203.0.113.7')
    expect(h.get('forwarded')).toBeNull()
    expect(h.get('x-forwarded-host')).toBe('scm-api.owner.workers.dev')
  })

  it('sends no client address at all when Cloudflare gave none', () => {
    const h = upstreamHeaders(
      new Request(`${API}/health`, { headers: { 'x-forwarded-for': '6.6.6.6' } }),
      'h',
    )
    expect(h.get('x-forwarded-for')).toBeNull()
    expect(h.get('x-real-ip')).toBeNull()
  })

  it('strips hop-by-hop headers, including the ones Connection names', () => {
    const h = stripHopByHop(
      new Headers({
        connection: 'close, x-secret-hop',
        'keep-alive': 'timeout=5',
        'x-secret-hop': '1',
        te: 'trailers',
        trailer: 'x',
        'proxy-authorization': 'Basic x',
        upgrade: 'h2c',
        accept: 'text/html',
      }),
    )
    expect([...h.keys()]).toEqual(['accept'])
  })

  it('streams a request body with a Content-Length through untouched', async () => {
    const origin = fakeOrigin()
    const payload = JSON.stringify({ name: 'club' })
    const res = await proxy(
      new Request(`${API}/v1/clubs`, {
        method: 'POST',
        body: payload,
        headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
      }),
      env(origin, 'api'),
    )
    expect(res.status).toBe(200)
    expect(new TextDecoder().decode(origin.calls[0]!.body!)).toBe(payload)
    expect(origin.calls[0]!.init.method).toBe('POST')
  })
})

describe('body size cap', () => {
  it('refuses a declared body over the cap before calling the origin (problem+json on the API)', async () => {
    const origin = fakeOrigin()
    const res = await proxy(
      new Request(`${API}/v1/x`, {
        method: 'POST',
        body: 'x'.repeat(11),
        headers: { 'content-length': '11' },
      }),
      env(origin, 'api', '10'),
    )
    expect(res.status).toBe(413)
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect(await res.json()).toMatchObject({ status: 413, code: 'payload_too_large' })
    expect(origin.calls).toHaveLength(0)
  })

  it('refuses a malformed Content-Length', async () => {
    const res = await proxy(
      new Request(`${SITE}/x`, { method: 'POST', body: 'x', headers: { 'content-length': '1e3' } }),
      env(fakeOrigin()),
    )
    expect(res.status).toBe(413)
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8')
  })

  it('counts a body without Content-Length while streaming and answers 413 past the cap', async () => {
    const init = { method: 'POST', duplex: 'half' } as RequestInit
    const small = await proxy(
      new Request(`${SITE}/upload`, { ...init, body: streamOf('abc', 'def') }),
      env(fakeOrigin(), 'web', '10'),
    )
    expect(small.status).toBe(200)

    const big = await proxy(
      new Request(`${SITE}/upload`, { ...init, body: streamOf('abcdef', 'ghijkl') }),
      env(fakeOrigin(), 'web', '10'),
    )
    expect(big.status).toBe(413)
  })

  it('defaults the cap to 1 MiB when MAX_BODY_BYTES is unset or invalid', async () => {
    for (const max of [undefined, 'lots', '-1']) {
      const res = await proxy(
        new Request(`${API}/x`, {
          method: 'POST',
          body: 'x',
          headers: { 'content-length': String(DEFAULT_MAX_BODY_BYTES + 1) },
        }),
        env(fakeOrigin(), 'api', max),
      )
      expect(res.status, String(max)).toBe(413)
    }
  })
})

describe('response', () => {
  it('streams the body: the first chunk arrives before the origin has finished', async () => {
    let finish!: () => void
    const done = new Promise<void>((r) => (finish = r))
    const enc = new TextEncoder()
    const origin = fakeOrigin(
      () =>
        new Response(
          new ReadableStream({
            async start(c) {
              c.enqueue(enc.encode('first'))
              await done
              c.enqueue(enc.encode('second'))
              c.close()
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    )
    const res = await proxy(new Request(`${SITE}/stream`), env(origin))
    const reader = res.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first')
    finish()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('second')
    expect((await reader.read()).done).toBe(true)
  })

  it('passes redirects to the client and moves its own-host http Location to https', async () => {
    const origin = fakeOrigin(
      () =>
        new Response(null, {
          status: 307,
          headers: { location: 'http://scm-web.owner.workers.dev/vi' },
        }),
    )
    const res = await proxy(new Request(`${SITE}/`), env(origin))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('https://scm-web.owner.workers.dev/vi')

    const bare = fakeOrigin(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://scm-web.owner.workers.dev' },
        }),
    )
    const res2 = await proxy(new Request(`${SITE}/x`), env(bare))
    expect(res2.headers.get('location')).toBe('https://scm-web.owner.workers.dev')

    const other = fakeOrigin(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://accounts.example/sign-in' },
        }),
    )
    const res3 = await proxy(new Request(`${SITE}/x`), env(other))
    expect(res3.headers.get('location')).toBe('https://accounts.example/sign-in')
  })

  it('strips hop-by-hop headers from the response and keeps status and the rest', async () => {
    const origin = fakeOrigin(
      () =>
        new Response('gone', {
          status: 410,
          statusText: 'Gone',
          headers: { connection: 'x-internal', 'x-internal': '1', 'x-request-id': 'r1' },
        }),
    )
    const res = await proxy(new Request(`${SITE}/old`), env(origin))
    expect(res.status).toBe(410)
    expect(res.statusText).toBe('Gone')
    expect(res.headers.get('x-internal')).toBeNull()
    expect(res.headers.get('connection')).toBeNull()
    expect(res.headers.get('x-request-id')).toBe('r1')
    expect(await res.text()).toBe('gone')
  })

  it('answers 502 when the tunnel or the service is down, in the format of the target', async () => {
    const down = { fetch: () => Promise.reject(new Error('connect failed')) }
    const api = await proxy(new Request(`${API}/health`), env(down, 'api'))
    expect(api.status).toBe(502)
    expect(await api.json()).toMatchObject({ code: 'upstream_unreachable', status: 502 })
    expect(api.headers.get('cache-control')).toBe('no-store')
    const web = await proxy(new Request(`${SITE}/`), env(down, 'web'))
    expect(web.status).toBe(502)
    expect(await web.text()).toBe('502 Bad Gateway\n')
  })

  it('refuses WebSocket and other upgrades', async () => {
    const origin = fakeOrigin()
    const res = await proxy(
      new Request(`${SITE}/ws`, { headers: { upgrade: 'websocket' } }),
      env(origin),
    )
    expect(res.status).toBe(501)
    expect(origin.calls).toHaveLength(0)
  })
})

describe('no shared caching of authenticated responses', () => {
  const res = (headers: Record<string, string> = {}) => new Response('x', { headers })
  const req = (headers: Record<string, string> = {}) => new Request(`${SITE}/x`, { headers })

  it('marks responses to credentialed requests, or that set a cookie, private', () => {
    expect(needsPrivateCaching(req({ authorization: 'Bearer t' }), res(), '/v1/me')).toBe(true)
    expect(needsPrivateCaching(req({ cookie: 's=1' }), res(), '/vi/club')).toBe(true)
    expect(needsPrivateCaching(req(), res({ 'set-cookie': 'a=1' }), '/')).toBe(true)
    expect(
      needsPrivateCaching(
        req({ cookie: 's=1' }),
        res({ 'cache-control': 'public, max-age=60' }),
        '/x',
      ),
    ).toBe(true)
  })

  it('leaves public responses, static assets and already private answers alone', () => {
    expect(needsPrivateCaching(req(), res({ 'cache-control': 'public, max-age=60' }), '/')).toBe(
      false,
    )
    expect(needsPrivateCaching(req({ cookie: 's=1' }), res(), '/_next/static/chunks/a.js')).toBe(
      false,
    )
    expect(needsPrivateCaching(req({ cookie: 's=1' }), res(), '/favicon.ico')).toBe(false)
    expect(
      needsPrivateCaching(req({ cookie: 's=1' }), res({ 'cache-control': 'no-store' }), '/x'),
    ).toBe(false)
    expect(
      needsPrivateCaching(
        req({ authorization: 'Bearer t' }),
        res({ 'cache-control': 'private, max-age=0' }),
        '/x',
      ),
    ).toBe(false)
  })

  it('rewrites Cache-Control on the proxied response', async () => {
    const origin = fakeOrigin(
      () => new Response('me', { headers: { 'cache-control': 'max-age=300' } }),
    )
    const r = await proxy(
      new Request(`${API}/v1/me`, { headers: { authorization: 'Bearer t' } }),
      env(origin, 'api'),
    )
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    const pub = await proxy(new Request(`${API}/health`), env(origin, 'api'))
    expect(pub.headers.get('cache-control')).toBe('max-age=300')
  })
})

describe('Worker entry point', () => {
  it('proxies through the ORIGIN binding', async () => {
    const origin = fakeOrigin(() => new Response('hello'))
    const res = await handler.fetch(new Request(`${SITE}/`), env(origin))
    expect(await res.text()).toBe('hello')
    expect(origin.calls).toHaveLength(1)
  })
})
