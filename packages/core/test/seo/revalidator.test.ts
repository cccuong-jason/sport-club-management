/**
 * The HTTP revalidator (ADR 0043) against a fake fetch: request shape, error codes, config
 * checks; the secret never appears in an error.
 */
import { describe, expect, test } from 'vitest'
import {
  FakeRevalidator,
  httpRevalidator,
  type RevalidateError,
  revalidatorFromEnv,
} from '../../src/seo/revalidator'

const SECRET = 's'.repeat(40)
const URL_ = 'https://web.example/api/revalidate'

function fakeFetch(answer: number | 'throw') {
  const calls: { url: string; init: RequestInit }[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    if (answer === 'throw') throw new Error(`connect failed ${SECRET}`)
    return new Response(null, { status: answer })
  }) as typeof fetch
  return { f, calls }
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    expect(String((e as Error).message)).not.toContain(SECRET)
    return (e as RevalidateError).code
  }
  return null
}

describe('httpRevalidator', () => {
  test('posts tags and paths with the bearer secret', async () => {
    const { f, calls } = fakeFetch(200)
    await httpRevalidator({ url: URL_, secret: SECRET, fetch: f }).revalidate({
      tags: ['sitemap'],
      paths: ['/vi/x'],
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(URL_)
    expect(calls[0]!.init.method).toBe('POST')
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${SECRET}`,
    )
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ tags: ['sitemap'], paths: ['/vi/x'] })
  })

  test.each([
    [401, 'revalidate_unauthorized'],
    [403, 'revalidate_unauthorized'],
    [400, 'revalidate_rejected'],
    [500, 'revalidate_failed'],
    [503, 'revalidate_failed'],
    ['throw' as const, 'revalidate_unreachable'],
  ])('%s -> %s', async (answer, code) => {
    const { f } = fakeFetch(answer)
    expect(
      await codeOf(
        httpRevalidator({ url: URL_, secret: SECRET, fetch: f }).revalidate({
          tags: [],
          paths: ['/x'],
        }),
      ),
    ).toBe(code)
  })

  test('config: short secret, plain http off localhost', () => {
    expect(() => httpRevalidator({ url: URL_, secret: 'short' })).toThrow(/SEO_REVALIDATE_SECRET/)
    expect(() =>
      httpRevalidator({ url: 'http://web.example/api/revalidate', secret: SECRET }),
    ).toThrow(/https/)
    expect(() =>
      httpRevalidator({ url: 'http://localhost:3000/api/revalidate', secret: SECRET }),
    ).not.toThrow()
    expect(() =>
      httpRevalidator({ url: 'http://127.0.0.1:3000/api/revalidate', secret: SECRET }),
    ).not.toThrow()
  })

  test('config: plain http to a compose service name (self-host, ADR 0049), not to an address', () => {
    expect(() =>
      httpRevalidator({ url: 'http://web:3000/api/revalidate', secret: SECRET }),
    ).not.toThrow()
    for (const url of [
      'http://10.0.0.5:3000/api/revalidate',
      'http://web.internal/api/revalidate',
      'ftp://web/api/revalidate',
    ]) {
      expect(() => httpRevalidator({ url, secret: SECRET }), url).toThrow(/https/)
    }
  })

  test('from env: both values or none', () => {
    expect(revalidatorFromEnv({})).toBeNull()
    expect(revalidatorFromEnv({ SEO_REVALIDATE_URL: URL_ })).toBeNull()
    expect(revalidatorFromEnv({ SEO_REVALIDATE_URL: URL_, SEO_REVALIDATE_SECRET: '  ' })).toBeNull()
    expect(
      revalidatorFromEnv({ SEO_REVALIDATE_URL: URL_, SEO_REVALIDATE_SECRET: SECRET }),
    ).not.toBeNull()
    const { f, calls } = fakeFetch(204)
    return revalidatorFromEnv({ SEO_REVALIDATE_URL: URL_, SEO_REVALIDATE_SECRET: SECRET }, f)!
      .revalidate({ tags: ['sitemap'], paths: [] })
      .then(() => expect(calls).toHaveLength(1))
  })
})

describe('FakeRevalidator', () => {
  test('records calls, fails on demand, unions tags and paths', async () => {
    const r = new FakeRevalidator()
    r.failNext(1, 'revalidate_unauthorized')
    expect(await codeOf(r.revalidate({ tags: ['a'], paths: [] }))).toBe('revalidate_unauthorized')
    await r.revalidate({ tags: ['b', 'a'], paths: ['/y'] })
    await r.revalidate({ tags: ['a'], paths: ['/x'] })
    expect(r.calls).toHaveLength(2)
    expect(r.tags).toEqual(['a', 'b'])
    expect(r.paths).toEqual(['/x', '/y'])
  })
})
