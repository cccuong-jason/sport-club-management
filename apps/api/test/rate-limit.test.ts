import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import { HttpProblem } from '../src/problem'
import { enforce, fixedWindowLimiter, rateKey } from '../src/rate-limit'

describe('fixedWindowLimiter', () => {
  test('allows the limit, refuses the next, resets after the window', async () => {
    const l = fixedWindowLimiter({ limit: 2, windowMs: 1000 })
    expect(await l.take('k', 0)).toEqual({ allowed: true, limit: 2, remaining: 1, resetMs: 1000 })
    expect(await l.take('k', 400)).toEqual({ allowed: true, limit: 2, remaining: 0, resetMs: 600 })
    expect(await l.take('k', 999)).toEqual({ allowed: false, limit: 2, remaining: 0, resetMs: 1 })
    expect(await l.take('k', 1000)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetMs: 1000,
    })
  })

  test('keys are independent', async () => {
    const l = fixedWindowLimiter({ limit: 1, windowMs: 1000 })
    expect((await l.take('a', 0)).allowed).toBe(true)
    expect((await l.take('a', 1)).allowed).toBe(false)
    expect((await l.take('b', 1)).allowed).toBe(true)
  })

  test('memory is capped: the oldest key is evicted first', async () => {
    const l = fixedWindowLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 })
    await l.take('a', 0)
    await l.take('b', 0)
    await l.take('c', 0) // evicts a
    expect((await l.take('a', 1)).allowed).toBe(true)
    expect((await l.take('c', 1)).allowed).toBe(false)
  })
})

describe('rateKey', () => {
  const ctx = (headers: Record<string, string>) =>
    ({ req: { header: (n: string) => headers[n] } }) as unknown as Context

  test('a user id wins; otherwise the first forwarded address, the real ip, or unknown', () => {
    expect(rateKey(ctx({ 'x-forwarded-for': '1.1.1.1' }), 'u1')).toBe('user:u1')
    expect(rateKey(ctx({ 'x-forwarded-for': ' 1.1.1.1 , 10.0.0.1' }), null)).toBe('ip:1.1.1.1')
    expect(rateKey(ctx({ 'x-real-ip': '2.2.2.2' }), null)).toBe('ip:2.2.2.2')
    expect(rateKey(ctx({}), null)).toBe('ip:unknown')
  })
})

describe('enforce', () => {
  function headersOf() {
    const set: Record<string, string> = {}
    return { set, c: { header: (k: string, v: string) => (set[k] = v) } as unknown as Context }
  }

  test('sets the RateLimit headers and passes an allowed request', () => {
    const { set, c } = headersOf()
    enforce(c, { allowed: true, limit: 5, remaining: 4, resetMs: 1500 })
    expect(set).toEqual({
      'ratelimit-limit': '5',
      'ratelimit-remaining': '4',
      'ratelimit-reset': '2',
    })
  })

  test('refuses with 429 rate_limited and a Retry-After of at least one second', () => {
    const { set, c } = headersOf()
    let thrown: unknown
    try {
      enforce(c, { allowed: false, limit: 5, remaining: 0, resetMs: 0 })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(HttpProblem)
    expect(thrown).toMatchObject({ code: 'too_many_requests', problemCode: 'rate_limited' })
    expect(set['retry-after']).toBe('1')
  })
})
