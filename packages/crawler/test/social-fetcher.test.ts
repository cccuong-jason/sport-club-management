import { describe, expect, test } from 'vitest'
import {
  createBrowserFetcher,
  DEFAULT_PACING,
  fakeBrowserDriver,
  memorySocialState,
  SocialStopError,
  type HostLimiter,
} from '../src'
import { fixture } from './helpers'
import { openPacing, T0, testFetcher } from './social-helpers'

const URL1 = 'https://www.facebook.com/thanhdat.pitch'
const ok = (html = '<div role="main">ok</div>') => fakeBrowserDriver({ [URL1]: { html } })
const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return (e as { code?: string }).code ?? (e as Error).message
  }
  return 'resolved'
}

describe('browser fetcher: guard order', () => {
  test('a page load returns the rendered HTML as an Http response and uses the budget', async () => {
    const driver = ok()
    const { fetcher, state, sleeps } = testFetcher('facebook', driver)
    const res = await fetcher.httpFor('run-1')(URL1)
    expect(res).toMatchObject({ url: URL1, status: 200, contentType: 'text/html' })
    expect(res.text()).toContain('ok')
    expect(new TextDecoder().decode(res.bytes)).toBe(res.text())
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(state.usage('facebook', '2026-12-05').navigations).toBe(1)
    expect(driver.opened).toEqual(['facebook'])
    expect(sleeps).toEqual([2_750]) // the first slot is free; one pause before a scroll that finds nothing
  })

  test('only https URLs of the platform', async () => {
    const { fetcher } = testFetcher('facebook', ok())
    const http = fetcher.httpFor(null)
    expect(await code(http('http://www.facebook.com/x'))).toBe('unsupported_url')
    expect(await code(http('https://www.tiktok.com/@x'))).toBe('unsupported_url')
    expect(await code(http('https://evilfacebook.com/x'))).toBe('unsupported_url')
    expect(await code(http('not a url'))).toBe('unsupported_url')
    const t = testFetcher(
      'tiktok',
      fakeBrowserDriver({ 'https://www.tiktok.com/@x': { html: 'x' } }),
    )
    expect(await code(t.fetcher.httpFor(null)('https://www.tiktok.com/@x'))).toBe('resolved')
  })

  test('kill switch first, then halted and paused states', async () => {
    const driver = ok()
    const k = testFetcher('facebook', driver, { killSwitch: () => true })
    expect(await code(k.fetcher.httpFor(null)(URL1))).toBe('social_kill_switch')
    const state = memorySocialState()
    state.set('facebook', { status: 'halted', reason: 'checkpoint' })
    expect(await code(testFetcher('facebook', driver, { state }).fetcher.httpFor(null)(URL1))).toBe(
      'social_source_halted',
    )
    state.set('facebook', { status: 'paused', reason: 'owner_paused' })
    expect(await code(testFetcher('facebook', driver, { state }).fetcher.httpFor(null)(URL1))).toBe(
      'social_paused',
    )
    expect(driver.calls).toEqual([])
  })

  test('outside active hours (Asia/Ho_Chi_Minh)', async () => {
    const driver = ok()
    const night = () => new Date('2026-12-05T15:00:00Z') // 22:00 local
    const { fetcher } = testFetcher('facebook', driver, {
      pacing: { activeHours: DEFAULT_PACING.facebook.activeHours },
      now: night,
    })
    expect(await code(fetcher.httpFor(null)(URL1))).toBe('social_outside_hours')
    expect(driver.calls).toEqual([])
  })

  test("the run's page budget", async () => {
    const { fetcher } = testFetcher('facebook', ok())
    expect(await code(fetcher.httpFor('r', async () => false)(URL1))).toBe('budget_pages')
  })

  test('the daily budget per account', async () => {
    const driver = ok()
    const { fetcher, state } = testFetcher('facebook', driver, { pacing: { dailyNavigations: 2 } })
    const http = fetcher.httpFor(null)
    await http(URL1)
    await http(URL1)
    expect(await code(http(URL1))).toBe('social_budget_daily')
    expect(driver.calls).toHaveLength(2)
    expect(state.usage('facebook', '2026-12-05').navigations).toBe(2)
  })

  test('human gap between page loads, from the shared slot', async () => {
    const reserved: [string, number][] = []
    const limiter: HostLimiter = {
      async reserve(host, interval) {
        reserved.push([host, interval])
        return reserved.length === 1 ? 0 : 90_000
      },
    }
    const sleeps: number[] = []
    const fetcher = createBrowserFetcher({
      platform: 'facebook',
      driver: ok(),
      state: memorySocialState(),
      limiter,
      pacing: openPacing('facebook', { scrollsPerPage: 0 }),
      killSwitch: () => false,
      now: () => T0,
      random: () => 0.5,
      sleep: async (ms) => void sleeps.push(ms),
    })
    const http = fetcher.httpFor(null)
    await http(URL1)
    await http(URL1)
    expect(reserved).toEqual([
      ['browser:facebook', 97_500],
      ['browser:facebook', 97_500],
    ])
    expect(sleeps).toEqual([90_000])
  })

  test('a wait longer than maxWaitMs gives the slot back as rate_limited (retryable)', async () => {
    const limiter: HostLimiter = { reserve: async () => 999_999 }
    const fetcher = createBrowserFetcher({
      platform: 'facebook',
      driver: ok(),
      state: memorySocialState(),
      limiter,
      pacing: openPacing('facebook'),
      killSwitch: () => false,
    })
    await expect(fetcher.httpFor(null)(URL1)).rejects.toMatchObject({
      code: 'rate_limited',
      retryable: true,
    })
  })

  test('the kill switch and the state are checked again after the wait', async () => {
    let kill = false
    const limiter: HostLimiter = { reserve: async () => 1_000 }
    const state = memorySocialState()
    const driver = ok()
    const make = (sleep: () => void) =>
      createBrowserFetcher({
        platform: 'facebook',
        driver,
        state,
        limiter,
        pacing: openPacing('facebook'),
        killSwitch: () => kill,
        now: () => T0,
        sleep: async () => sleep(),
      })
    expect(await code(make(() => (kill = true)).httpFor(null)(URL1))).toBe('social_kill_switch')
    kill = false
    expect(
      await code(
        make(() => state.set('facebook', { status: 'paused', reason: 'owner_paused' })).httpFor(
          null,
        )(URL1),
      ),
    ).toBe('social_paused')
    expect(driver.calls).toEqual([])
    expect(state.usage('facebook', '2026-12-05').navigations).toBe(0)
  })
})

describe('browser fetcher: stop pages halt the platform', () => {
  test.each([
    [
      'checkpoint redirect',
      { html: '<p>x</p>', finalUrl: 'https://www.facebook.com/checkpoint/1/' },
      'checkpoint',
    ],
    ['login wall', { html: fixture('social/fb-login.html') }, 'login_wall'],
    ['captcha', { html: fixture('social/fb-captcha.html') }, 'captcha'],
    ['temporarily blocked', { html: fixture('social/fb-blocked.html') }, 'rate_limited'],
    ['HTTP 429', { html: '<p>x</p>', status: 429 }, 'rate_limited'],
  ])('%s', async (_, page, reason) => {
    const driver = fakeBrowserDriver({ [URL1]: page })
    const { fetcher, state } = testFetcher('facebook', driver)
    const err = await fetcher
      .httpFor('run-9')(URL1)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SocialStopError)
    expect(err).toMatchObject({ reason, code: `social_stop_${reason}`, retryable: false })
    expect(state.halts).toEqual([{ platform: 'facebook', reason, runId: 'run-9' }])
    expect(await state.state('facebook')).toEqual({ status: 'halted', reason })
    expect(driver.scrolls).toBe(0)
    // Nothing more happens on a halted platform.
    expect(await code(fetcher.httpFor(null)(URL1))).toBe('social_source_halted')
    expect(driver.calls).toHaveLength(1)
  })

  test('a stop page that appears while scrolling', async () => {
    const driver = fakeBrowserDriver({
      [URL1]: {
        html: '<div role="feed">a</div>',
        afterScroll: ['<div role="feed">b</div>', fixture('social/fb-login.html')],
      },
    })
    const { fetcher, state } = testFetcher('facebook', driver)
    await expect(fetcher.httpFor(null)(URL1)).rejects.toMatchObject({ reason: 'login_wall' })
    expect(state.halts).toHaveLength(1)
    expect(state.usage('facebook', '2026-12-05').scrolls).toBe(2)
  })

  test('a second halt of an already halted platform is not recorded twice', async () => {
    const state = memorySocialState()
    expect(await state.halt('facebook', 'captcha', null)).toBe(true)
    expect(await state.halt('facebook', 'checkpoint', null)).toBe(false)
    expect(state.halts).toHaveLength(1)
  })
})

describe('browser fetcher: scrolling, errors, sessions', () => {
  test('scrolls up to the limit with random pauses and stops when the page stops growing', async () => {
    const driver = fakeBrowserDriver({ [URL1]: { html: 'a', afterScroll: ['b', 'c'] } })
    const { fetcher, state, sleeps } = testFetcher('facebook', driver)
    const res = await fetcher.httpFor(null)(URL1)
    expect(res.text()).toBe('c')
    expect(driver.scrolls).toBe(2)
    expect(sleeps).toEqual([2_750, 2_750, 2_750]) // a pause before each attempt, the third finds no more
    expect(state.usage('facebook', '2026-12-05').scrolls).toBe(2)
  })

  test('the request can ask for fewer scrolls, never more than the pacing allows', async () => {
    const tall = { html: 'a', afterScroll: Array.from({ length: 30 }, (_, i) => `p${i}`) }
    const driver = fakeBrowserDriver({ [URL1]: tall })
    const { fetcher } = testFetcher('facebook', driver)
    const http = fetcher.httpFor(null) as (
      url: string,
      req?: { scrolls?: number },
    ) => Promise<unknown>
    await http(URL1, { scrolls: 1 })
    expect(driver.scrolls).toBe(1)
    await http(URL1, { scrolls: 99 })
    expect(driver.scrolls).toBe(1 + 4)
    await http(URL1, { scrolls: -3 })
    expect(driver.scrolls).toBe(5)
  })

  test.each([
    [404, 'not_found'],
    [410, 'not_found'],
    [500, 'upstream_error'],
    [403, 'upstream_rejected'],
  ])('HTTP %i -> %s', async (status, expected) => {
    const { fetcher } = testFetcher(
      'facebook',
      fakeBrowserDriver({ [URL1]: { html: '<p>x</p>', status } }),
    )
    expect(await code(fetcher.httpFor(null)(URL1))).toBe(expected)
  })

  test('a null status (served from cache) is a 200', async () => {
    const { fetcher } = testFetcher(
      'facebook',
      fakeBrowserDriver({ [URL1]: { html: 'x', status: null } }),
    )
    expect((await fetcher.httpFor(null)(URL1)).status).toBe(200)
  })

  test('navigation errors are retryable: timeout or browser_error', async () => {
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' })
    const t = testFetcher('facebook', fakeBrowserDriver({ [URL1]: { html: '', error: timeout } }))
    await expect(t.fetcher.httpFor(null)(URL1)).rejects.toMatchObject({
      code: 'timeout',
      retryable: true,
    })
    const b = testFetcher(
      'facebook',
      fakeBrowserDriver({ [URL1]: { html: '', error: new Error('crash') } }),
    )
    await expect(b.fetcher.httpFor(null)(URL1)).rejects.toMatchObject({
      code: 'browser_error',
      retryable: true,
    })
  })

  test('a browser that does not start: browser_unavailable, and the next call tries again', async () => {
    const driver = fakeBrowserDriver({}, { openError: new Error('no chromium') })
    const { fetcher } = testFetcher('facebook', driver)
    expect(await code(fetcher.httpFor(null)(URL1))).toBe('browser_unavailable')
    expect(await code(fetcher.httpFor(null)(URL1))).toBe('browser_unavailable')
    await fetcher.close()
  })

  test('one session, opened lazily and closed once', async () => {
    const driver = ok()
    const { fetcher } = testFetcher('facebook', driver)
    await fetcher.close()
    expect(driver.closed).toBe(0)
    await fetcher.httpFor(null)(URL1)
    await fetcher.httpFor(null)(URL1)
    expect(driver.opened).toEqual(['facebook'])
    await fetcher.close()
    await fetcher.close()
    expect(driver.closed).toBe(1)
  })

  test('page loads are serialised even when requested concurrently', async () => {
    const order: string[] = []
    let open = 0
    let maxOpen = 0
    const driver = fakeBrowserDriver({ [URL1]: { html: 'x' } })
    const realOpen = driver.open.bind(driver)
    driver.open = async (p) => {
      const s = await realOpen(p)
      return {
        ...s,
        async goto(url, o) {
          open++
          maxOpen = Math.max(maxOpen, open)
          order.push('start')
          await new Promise((r) => setTimeout(r, 5))
          order.push('end')
          open--
          return s.goto(url, o)
        },
      }
    }
    const { fetcher } = testFetcher('facebook', driver)
    const http = fetcher.httpFor(null)
    const results = await Promise.allSettled([
      http(URL1),
      http(URL1),
      http('http://bad'),
      http(URL1),
    ])
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'rejected',
      'fulfilled',
    ])
    expect(maxOpen).toBe(1)
    expect(order).toEqual(['start', 'end', 'start', 'end', 'start', 'end'])
  })
})
