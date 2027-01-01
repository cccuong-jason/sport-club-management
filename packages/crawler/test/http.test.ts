import { describe, expect, test } from 'vitest'
import { CrawlError } from '../src/errors'
import { createHttp } from '../src/http'
import { isAllowed, parseRobots, robotsChecker } from '../src/robots'
import { memoryHostLimiter } from '../src/store'
import { fakeFetch, html, testHttp } from './helpers'

const code = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(CrawlError)
  return { code: (e as CrawlError).code, retryable: (e as CrawlError).retryable }
}

describe('createHttp', () => {
  test('sends the configured User-Agent and returns decoded text', async () => {
    const f = fakeFetch(() => html('<p>ok</p>'))
    const res = await testHttp(f)('https://example.test/a')
    expect(res.text()).toBe('<p>ok</p>')
    expect(res.contentType).toBe('text/html')
    expect((f.calls[0]!.init!.headers as Record<string, string>)['user-agent']).toBe(
      'test-crawler/1.0',
    )
  })

  test.each([
    [429, 'upstream_busy', true],
    [503, 'upstream_busy', true],
    [500, 'upstream_error', true],
    [403, 'upstream_denied', false],
    [404, 'not_found', false],
    [406, 'upstream_rejected', false],
  ])('status %i -> %s (retryable %s)', async (status, expected, retryable) => {
    const http = testHttp(fakeFetch(() => new Response('x', { status })))
    expect(await code(http('https://example.test/'))).toEqual({ code: expected, retryable })
  })

  test('network errors and timeouts are retryable', async () => {
    const boom = testHttp(fakeFetch(() => Promise.reject(new TypeError('fetch failed'))))
    expect(await code(boom('https://example.test/'))).toEqual({
      code: 'network_error',
      retryable: true,
    })
    const slow = testHttp(
      fakeFetch(() => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' }))),
    )
    expect(await code(slow('https://example.test/'))).toEqual({ code: 'timeout', retryable: true })
  })

  test('caps the body size, declared or streamed', async () => {
    const big = 'x'.repeat(2_000)
    const declared = testHttp(
      fakeFetch(() => new Response(big, { headers: { 'content-length': '2000' } })),
      { maxBytes: 1_000 },
    )
    expect(await code(declared('https://example.test/'))).toEqual({
      code: 'too_large',
      retryable: false,
    })
    const streamed = testHttp(
      fakeFetch(() => new Response(big)),
      { maxBytes: 1_000 },
    )
    expect(await code(streamed('https://example.test/'))).toEqual({
      code: 'too_large',
      retryable: false,
    })
  })

  test('takes a page from the run budget, except when told not to', async () => {
    let left = 1
    const take = async () => left-- > 0
    const http = testHttp(
      fakeFetch(() => html('ok')),
      {},
      take,
    )
    await http('https://example.test/1')
    expect(await code(http('https://example.test/2'))).toEqual({
      code: 'budget_pages',
      retryable: false,
    })
    await expect(
      http('https://example.test/robots.txt', { countsAsPage: false }),
    ).resolves.toBeTruthy()
  })

  test('waits for the host slot, and gives the job back when the wait is too long', async () => {
    const waits: number[] = []
    let t = 0
    const cfg = {
      fetch: fakeFetch(() => html('ok')),
      limiter: memoryHostLimiter(() => t),
      userAgent: 'x',
      hostIntervalsMs: { default: 1_000, 'slow.test': 50_000 },
      timeoutMs: 1_000,
      maxBytes: 1_000,
      maxWaitMs: 10_000,
      sleep: async (ms: number) => {
        waits.push(ms)
      },
    }
    const http = createHttp(cfg)
    await http('https://a.test/1')
    await http('https://a.test/2')
    await http('https://b.test/1')
    expect(waits).toEqual([1_000])
    await http('https://slow.test/1')
    t = 0
    expect(await code(http('https://slow.test/2'))).toEqual({
      code: 'rate_limited',
      retryable: true,
    })
  })

  test('refuses non-http URLs', async () => {
    const http = testHttp(fakeFetch(() => html('ok')))
    expect(await code(http('file:///etc/passwd'))).toEqual({
      code: 'unsupported_url',
      retryable: false,
    })
  })
})

describe('robots.txt', () => {
  const robots = parseRobots(`
# comment
User-agent: *
Disallow: /private
Allow: /private/prices
Disallow: /*.pdf$

User-agent: test-crawler
User-agent: other-bot
Disallow: /no-crawler
Disallow:
`)

  test('longest match wins; allow wins a tie', () => {
    expect(isAllowed(robots, 'generic-bot', '/private/x')).toBe(false)
    expect(isAllowed(robots, 'generic-bot', '/private/prices')).toBe(true)
    expect(isAllowed(robots, 'generic-bot', '/public')).toBe(true)
  })

  test('wildcards and end anchors', () => {
    expect(isAllowed(robots, 'generic-bot', '/files/list.pdf')).toBe(false)
    expect(isAllowed(robots, 'generic-bot', '/files/list.pdf?x=1')).toBe(true)
  })

  test('a group naming our agent replaces the * group', () => {
    expect(isAllowed(robots, 'test-crawler/0.1', '/private/x')).toBe(true)
    expect(isAllowed(robots, 'test-crawler/0.1', '/no-crawler/a')).toBe(false)
  })

  test('checker: 404 allows all, 5xx retries later, disallowed paths throw', async () => {
    const make = (status: number, body = '') =>
      robotsChecker(
        testHttp(
          fakeFetch((url) =>
            url.endsWith('/robots.txt') ? new Response(body, { status }) : html('page'),
          ),
        ),
        'test-crawler',
      )
    await expect(make(404)('https://a.test/x')).resolves.toBeUndefined()
    expect(await code(make(500)('https://a.test/x'))).toEqual({
      code: 'upstream_error',
      retryable: true,
    })
    expect(await code(make(403)('https://a.test/x'))).toEqual({
      code: 'upstream_denied',
      retryable: false,
    })
    const deny = make(200, 'User-agent: *\nDisallow: /')
    expect(await code(deny('https://a.test/x'))).toEqual({
      code: 'robots_disallowed',
      retryable: false,
    })
  })

  test('checker fetches robots.txt once per origin', async () => {
    const f = fakeFetch(() => new Response('User-agent: *\nAllow: /', { status: 200 }))
    const check = robotsChecker(testHttp(f), 'x')
    await check('https://a.test/1')
    await check('https://a.test/2')
    await check('https://b.test/1')
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://a.test/robots.txt',
      'https://b.test/robots.txt',
    ])
  })
})
