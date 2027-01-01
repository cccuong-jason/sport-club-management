import { ExternalGame } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  GameSource,
  loadGameSources,
  runGameSource,
  vmitoParser,
  type GameRunOptions,
} from '../src/games'
import { fakeFetch, html } from './helpers'

/*
 * Every page here is made up. The shape follows the site's inline data; names, numbers and ids
 * do not exist. The "secret" values stand for what the real pages carry and we must not keep.
 */

const NOW = new Date('2030-03-01T00:00:00.000Z')
const source = loadGameSources().find((s) => s.id === 'vmito')!
const LIST = 'https://vmito.com/vi/sessions'
const gameUrl = (id: string) => `${LIST}/${id}`

const SECRETS = {
  title: 'secret-title with "quotes" ]} and Host Name',
  slug: 'secret-slug',
  phone: '0900000000',
  avatar: 'https://img.example.test/secret-avatar.jpg',
  note: 'secret-note',
  wifi: 'secret-wifi',
}

const session = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: SECRETS.slug,
  name: SECRETS.title,
  description: SECRETS.note,
  hostName: 'secret-host',
  hostPhone: SECRETS.phone,
  location: 'secret-location',
  customLocationName: 'secret-place',
  sportType: 'BADMINTON',
  status: 'PREPARING',
  startTime: '2030-03-02T11:00:00.000Z',
  endTime: '2030-03-02T13:00:00.000Z',
  registrationOpen: true,
  allowNewPlayers: true,
  isInternal: false,
  accessCode: null,
  isCrawled: false,
  externalSource: null,
  requiredLevels: [2, 9, 1],
  numberOfCourts: 2,
  maxPlayersPerCourt: 8,
  _count: { players: 5, courts: 2 },
  host: {
    id: 'secret-id',
    name: 'secret-host',
    email: 'secret@example.test',
    image: SECRETS.avatar,
  },
  feeConfig: {
    feeType: 'FIXED',
    maleFee: 70000,
    femaleFee: 50000,
    splitPerPlayer: null,
    notes: SECRETS.note,
  },
  venue: {
    name: 'Riverside  Badminton',
    phone: SECRETS.phone,
    wifiPassword: SECRETS.wifi,
    district: 'Go Vap',
    newDistrict: 'Phuong Thong Tay Hoi',
    city: 'Ho Chi Minh',
    newCity: 'Thanh Pho Ho Chi Minh',
  },
  ...over,
})

/** A page with the data split over two chunks, as the site's framework streams it. */
const page = (key: string, value: unknown) => {
  const data = `7:["$","$L1",null,{"messages":{"initial":"x"},"${key}":${JSON.stringify(value)},"city":null}]`
  const cut = Math.floor(data.length / 2)
  return [data.slice(0, cut), data.slice(cut)]
    .map((c) => `<script>self.__next_f.push(${JSON.stringify([1, c])})</script>`)
    .join('')
}
const listing = (...items: unknown[]) => page('initialSessions', items)
const parser = vmitoParser(source)
const only = (over: Record<string, unknown>) =>
  parser.listing(listing(session('aaaaaaaaaa1', over)), NOW)

describe('game sources config', () => {
  test('every source is polite and small', () => {
    for (const s of loadGameSources()) {
      expect(s.rateLimitMs).toBeGreaterThanOrEqual(3_000)
      expect(s.maxRequestsPerRun).toBeLessThanOrEqual(60)
    }
  })

  test('a faster, bigger or duplicate source is refused', () => {
    expect(GameSource.safeParse({ ...source, rateLimitMs: 1_000 }).success).toBe(false)
    expect(GameSource.safeParse({ ...source, maxRequestsPerRun: 61 }).success).toBe(false)
    expect(() => loadGameSources({ sources: [source, source] })).toThrow('unique')
  })
})

describe('vmito parser', () => {
  test('keeps the facts of a game', () => {
    const { games, skipped } = parser.listing(listing(session('aaaaaaaaaa1')), NOW)
    expect(skipped).toEqual([])
    expect(games).toHaveLength(1)
    expect(ExternalGame.parse(games[0])).toEqual({
      source: 'vmito',
      sourceName: 'Vmito',
      sourceUrl: gameUrl('aaaaaaaaaa1'),
      sport: 'badminton',
      startsAt: '2030-03-02T18:00:00+07:00',
      endsAt: '2030-03-02T20:00:00+07:00',
      venueName: 'Riverside Badminton',
      area: {
        ward: 'Phuong Thong Tay Hoi',
        district: 'Go Vap',
        province: expect.any(String),
      },
      level: expect.stringContaining(' \u2013 '),
      price: { minVnd: 50000, maxVnd: 70000 },
      freePlaces: 11,
    })
  })

  test('keeps no title, person, contact, picture or free text', () => {
    const out = JSON.stringify(parser.listing(listing(session('aaaaaaaaaa1')), NOW))
    expect(out).not.toMatch(/secret/i)
    expect(out).not.toContain(SECRETS.phone)
  })

  test('levels are named from the lowest to the highest, whatever their codes', () => {
    const names = (source.settings.levels as [number, string][]).map((l) => l[1])
    expect(only({ requiredLevels: [2, 9, 1] }).games[0]!.level).toBe(
      `${names[0]} \u2013 ${names[3]}`,
    )
    expect(only({ requiredLevels: [8] }).games[0]!.level).toBe(names.at(-1))
    expect(only({ requiredLevels: [] }).games[0]!.level).toBeNull()
    expect(only({ requiredLevels: 'odd' }).games[0]!.level).toBeNull()
  })

  test('old and new names of a province give one name', () => {
    const area = (city: string | null, newCity: string | null) =>
      only({ venue: { name: 'X', city, newCity } }).games[0]!.area.province
    expect(area('Ho Chi Minh', null)).toBe(area(null, 'Thanh Pho Ho Chi Minh'))
    expect(area('Binh Duong', null)).toBe(area('Ho Chi Minh', null))
    expect(area('Atlantis', null)).toBe('Atlantis')
  })

  test.each([
    ['status', { status: 'CANCELLED' }, 'not_open'],
    ['closed registration', { registrationOpen: false }, 'not_open'],
    ['no new players', { allowNewPlayers: false }, 'not_open'],
    ['internal', { isInternal: true }, 'private'],
    ['access code', { accessCode: '1234' }, 'private'],
    ['copied by the site', { isCrawled: true }, 'reposted'],
    ['from another site', { externalSource: 'elsewhere' }, 'reposted'],
    ['started', { startTime: NOW.toISOString() }, 'started'],
    ['unknown sport', { sportType: 'CHESS' }, 'unsupported_sport'],
    ['ends before it starts', { endTime: '2030-03-02T10:00:00.000Z' }, 'unreadable'],
  ])('leaves out: %s', (_name, over, code) => {
    // Next to a good one: a page where nothing is readable is a different failure.
    const items = [session('aaaaaaaaaa1', over), session('bbbbbbbbbb2')]
    const r = parser.listing(listing(...items), NOW)
    expect(r.skipped).toEqual([code])
    expect(r.games.map((g) => g.sourceUrl)).toEqual([gameUrl('bbbbbbbbbb2')])
  })

  test.each(['Riverside 0912 345 678', 'Riverside zalo Someone', 'a@b.test', 'x'.repeat(121)])(
    'a venue name with a contact in it is not kept: %s',
    (name) => expect(only({ venue: { name } }).games[0]!.venueName).toBeNull(),
  )

  test('what the page does not say stays unknown', () => {
    const g = only({ venue: null, feeConfig: null, _count: null }).games[0]!
    expect(g).toMatchObject({ venueName: null, price: null, freePlaces: null })
    expect(g.area).toEqual({ ward: null, district: null, province: null })
    expect(only({ _count: { players: 99 } }).games[0]!.freePlaces).toBe(0)
    // Keys the site leaves out are unknown too, not a broken page.
    expect(only({ accessCode: undefined, externalSource: undefined }).games).toHaveLength(1)
    const split = { feeType: 'SPLIT', splitPerPlayer: 40000 }
    expect(only({ feeConfig: split }).games[0]!.price).toEqual({ minVnd: 40000, maxVnd: 40000 })
    expect(only({ feeConfig: { feeType: 'SPLIT' } }).games[0]!.price).toBeNull()
  })

  test.each([
    ['no data', '<html></html>'],
    ['another shape', page('initialSessions', { a: 1 })],
    ['null', page('initialSessions', null)],
    ['broken chunk', '<script>self.__next_f.push([1,"\\x"])</script>'],
    ['cut off', '<script>self.__next_f.push([1,"\\"initialSessions\\":[{"])</script>'],
    ['nothing readable', listing({ id: 'x' })],
  ])('a changed page is an error, not an empty list: %s', (_n, body) => {
    expect(() => parser.listing(body, NOW)).toThrow('page_changed')
  })

  test('an empty list is an empty list', () => {
    expect(parser.listing(listing(), NOW)).toEqual({ games: [], skipped: [] })
  })
})

describe('runGameSource', () => {
  const run = (
    handler: (url: string) => Response,
    over: Partial<GameRunOptions> & { source?: GameSource } = {},
  ) => {
    const { source: s = source, ...o } = over
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt') && !over.fetch ? html('User-agent: *\nAllow: /') : handler(url),
    )
    const waits: number[] = []
    return runGameSource(s, {
      fetch: f,
      now: () => NOW,
      sleep: async (ms) => void waits.push(ms),
      ...o,
    }).then((r) => ({ r, calls: f.calls, waits }))
  }
  const known = (id: string, over: Record<string, unknown> = {}) =>
    parser.listing(listing(session(id, over)), new Date(0)).games[0]!

  test('reads robots.txt, then the list, three seconds apart, as a generic client', async () => {
    const { r, calls, waits } = await run(() =>
      html(listing(session('bbbbbbbbbb2'), session('aaaaaaaaaa1'), session('aaaaaaaaaa1'))),
    )
    expect(calls.map((c) => c.url)).toEqual(['https://vmito.com/robots.txt', LIST])
    expect(waits).toHaveLength(1)
    expect(waits[0]).toBeGreaterThan(2_500)
    for (const c of calls) {
      expect(c.init!.redirect).toBe('manual')
      expect((c.init!.headers as Record<string, string>)['user-agent']).toMatch(
        /^[a-z-]+-crawler\/[\d.]+$/,
      )
    }
    expect(r).toMatchObject({ requests: 2, stopReason: null, skipped: { duplicate: 1 } })
    expect(r.games.map((g) => g.sourceUrl)).toEqual([
      gameUrl('aaaaaaaaaa1'),
      gameUrl('bbbbbbbbbb2'),
    ])
  })

  test('robots.txt decides', async () => {
    const f = fakeFetch(() => html('User-agent: *\nDisallow: /vi/sessions'))
    const r = await runGameSource(source, { fetch: f, now: () => NOW, sleep: async () => {} })
    expect(r).toMatchObject({
      games: [],
      requests: 1,
      stopReason: 'robots_disallowed',
      refused: true,
    })
  })

  test.each([
    [403, 'upstream_denied'],
    [429, 'upstream_busy'],
  ])('stops at once on %i, on robots.txt or a page', async (status, code) => {
    const all = fakeFetch(() => new Response('', { status }))
    const r = await runGameSource(source, { fetch: all, now: () => NOW, sleep: async () => {} })
    expect(r).toMatchObject({ requests: 1, stopReason: code })
    expect(all.calls).toHaveLength(1)

    const previous = [known('aaaaaaaaaa1'), known('bbbbbbbbbb2')]
    const later = await run(
      (url) => (url === LIST ? html(listing()) : new Response('', { status })),
      { previous },
    )
    expect(later.calls).toHaveLength(3)
    expect(later.r).toMatchObject({ games: [], stopReason: code, dropped: { unchecked: 2 } })
  })

  test.each([
    ['401', () => new Response('', { status: 401 }), 'upstream_denied', true],
    ['429', () => new Response('', { status: 429 }), 'upstream_busy', true],
    [
      'a challenge behind a 503',
      () => new Response('x', { status: 503, headers: { 'cf-mitigated': 'challenge' } }),
      'upstream_denied',
      true,
    ],
    [
      'a challenge that says 200',
      () => html('<script src="/cdn-cgi/challenge-platform/x.js"></script>'),
      'upstream_denied',
      true,
    ],
    ['a failure of the site', () => new Response('', { status: 503 }), 'upstream_busy', false],
    ['a changed page', () => html('<html></html>'), 'page_changed', false],
  ])('says whether the site turned us away: %s', async (_n, answer, stopReason, refused) => {
    const { r, calls } = await run(answer, { previous: [known('aaaaaaaaaa1')] })
    expect(r).toMatchObject({ games: [], gone: [], stopReason, refused })
    expect(calls).toHaveLength(2)
  })

  test('marks of a challenge on a page we can read are no challenge', async () => {
    const { r } = await run(() =>
      html(
        `<script src="/cdn-cgi/challenge-platform/x.js"></script>${listing(session('aaaaaaaaaa1'))}`,
      ),
    )
    expect(r).toMatchObject({ refused: false, stopReason: null })
    expect(r.games).toHaveLength(1)
  })

  test('a known game counts as gone only when its own page says so', async () => {
    const odd = page('initialSession', { id: 'bbbbbbbbbb2' })
    const { r } = await run(
      (url) =>
        url === LIST
          ? html(listing())
          : url.endsWith('1')
            ? new Response('', { status: 404 })
            : html(odd),
      { previous: [known('aaaaaaaaaa1'), known('bbbbbbbbbb2')] },
    )
    expect(r.gone).toEqual([gameUrl('aaaaaaaaaa1')])
    expect(r.dropped).toEqual({ gone: 1, unreadable: 1 })
  })

  test('the client may say how to reach us', async () => {
    const userAgent = 'example-crawler/1.0 (+https://example.test/bot)'
    const { calls } = await run(() => html(listing()), { userAgent })
    for (const c of calls)
      expect((c.init!.headers as Record<string, string>)['user-agent']).toBe(userAgent)
  })

  test('drops games that started, are gone or closed; keeps the others with fresh facts', async () => {
    const pages: Record<string, () => Response> = {
      [LIST]: () => html(listing(session('aaaaaaaaaa1'))),
      [gameUrl('bbbbbbbbbb2')]: () => new Response('', { status: 404 }),
      [gameUrl('cccccccccc3')]: () =>
        html(page('initialSession', session('cccccccccc3', { status: 'CANCELLED' }))),
      [gameUrl('dddddddddd4')]: () =>
        html(page('initialSession', session('dddddddddd4', { _count: { players: 15 } }))),
      [gameUrl('eeeeeeeeee5')]: () =>
        new Response('', { status: 302, headers: { location: 'https://elsewhere.test/' } }),
    }
    const { r, calls } = await run((url) => pages[url]!(), {
      previous: [
        known('aaaaaaaaaa1'),
        known('bbbbbbbbbb2'),
        known('cccccccccc3'),
        known('dddddddddd4'),
        known('eeeeeeeeee5'),
        known('ffffffffff6', { startTime: '2030-02-28T11:00:00.000Z' }),
      ],
    })
    expect(r.stopReason).toBeNull()
    expect(r.dropped).toEqual({ gone: 2, not_open: 1, started: 1 })
    expect(r.gone).toEqual(['bbbbbbbbbb2', 'cccccccccc3', 'eeeeeeeeee5'].map((id) => gameUrl(id)))
    expect(r.games.map((g) => [g.sourceUrl, g.freePlaces])).toEqual([
      [gameUrl('aaaaaaaaaa1'), 11],
      [gameUrl('dddddddddd4'), 1],
    ])
    // The started game cost no request, the redirect was not followed.
    expect(calls).toHaveLength(6)
  })

  test('never goes past the request limit, and an option cannot raise it', async () => {
    const previous = Array.from({ length: 80 }, (_, i) =>
      known(`game${String(i).padStart(8, '0')}`),
    )
    const answer = (url: string) =>
      url === LIST ? html(listing()) : html(page('initialSession', session(url.split('/').at(-1)!)))
    const big = await run(answer, { previous, maxRequests: 500 })
    expect(big.calls).toHaveLength(60)
    expect(big.r).toMatchObject({ stopReason: 'budget_requests', dropped: { unchecked: 22 } })
    expect(big.r.games).toHaveLength(58)
    const small = await run(answer, { previous, maxRequests: 3 })
    expect(small.calls).toHaveLength(3)
  })

  test.each(['guest', 'player-status', 'join-by-code'])(
    'a %s page is refused before any request, whatever robots.txt says',
    async (tail) => {
      const { r, calls } = await run(() => html(listing()), {
        source: { ...source, listingPaths: [`/vi/sessions/aaaaaaaaaa1/${tail}`] },
      })
      expect(calls).toHaveLength(0)
      expect(r.stopReason).toBe('outside_allowed_paths')
    },
  )

  test('blocked hosts and other hosts stay out', async () => {
    const other = { ...known('aaaaaaaaaa1'), sourceUrl: 'https://other.test/vi/sessions/abc' }
    const a = await run(() => html(listing()), { previous: [other] })
    expect(a.r.stopReason).toBe('blocked_host')
    expect(a.calls.every((c) => c.url.startsWith('https://vmito.com/'))).toBe(true)
    const b = await run(() => html(listing()), {
      source: { ...source, baseUrl: 'https://www.facebook.com' },
    })
    expect(b.calls).toHaveLength(0)
  })
})
