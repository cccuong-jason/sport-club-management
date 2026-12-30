import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAreas } from '@scm/crawler'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { gamesMain, type GamesReport } from '../src/games-cli'

/* All pages, venues and ids are made up. */

const NOW = new Date('2030-03-01T00:00:00.000Z')
const PROVINCE = loadAreas().find((a) => a.id === 'ho-chi-minh-city')!.name

const session = (id: string, venue: string) => ({
  id,
  name: 'secret-title',
  hostName: 'secret-host',
  sportType: 'BADMINTON',
  status: 'PREPARING',
  startTime: '2030-03-02T11:00:00.000Z',
  endTime: '2030-03-02T13:00:00.000Z',
  venue: { name: venue, district: 'Go Vap', city: 'Ho Chi Minh' },
})
const listing = `<script>self.__next_f.push(${JSON.stringify([
  1,
  `{"initialSessions":${JSON.stringify([
    session('aaaaaaaaaa1', 'Riverside'),
    session('bbbbbbbbbb2', 'Hilltop'),
  ])}}`,
])})</script>`

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'games-cli-'))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

const file = async (name: string, value: unknown) => {
  const path = join(dir, name)
  await writeFile(path, JSON.stringify(value))
  return path
}

const summary = (slug: string, name: string) => ({
  slug,
  name,
  nameSource: 'observed',
  nameLabel: null,
  status: 'unverified',
  location: null,
  district: 'Go Vap',
  distanceM: null,
  pitchTypes: [],
  sports: ['badminton'],
  priceFrom: null,
  confidence: 0.5,
  lastVerifiedAt: null,
})

async function cli(argv: string[], api?: (url: URL) => Response) {
  const calls: string[] = []
  let out = ''
  let err = ''
  const code = await gamesMain(
    argv,
    { out: (s) => void (out += s), err: (s) => void (err += s) },
    {
      now: () => NOW,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url)
        if (api && url.startsWith('https://api.test/')) return api(new URL(url))
        return new Response(url.endsWith('/robots.txt') ? 'User-agent: *\nAllow: /' : listing)
      },
    },
  )
  return { code, out, err, calls, report: () => JSON.parse(out) as GamesReport }
}

const RUN = ['--source', 'vmito', '--dry-run']

describe('games command', () => {
  test('prints cleaned games with our own label, and says the source is off', async () => {
    const r = await cli(RUN)
    expect(r.code).toBe(0)
    expect(r.out).not.toContain('secret')
    expect(r.report()).toMatchObject({
      dryRun: true,
      enabled: false,
      requests: 2,
      stopReason: null,
      counts: {
        games: 2,
        bySport: { badminton: 2 },
        byProvince: { [PROVINCE]: 2 },
        venues: null,
      },
    })
    expect(r.report().games[0]).toMatchObject({ label: 'Badminton, Go Vap', venue: null })
  })

  test('there is no run without --dry-run, and usage errors ask nothing of the site', async () => {
    const bad = [
      ['--source', 'vmito'],
      ['--source', 'nope', '--dry-run'],
      [...RUN, '--max-requests', '0'],
      [...RUN, '--what'],
      [...RUN, '--previous', join(dir, 'missing.json')],
      [...RUN, '--previous', await file('bad.json', { games: [{ title: 'x' }] })],
      [...RUN, '--venues', await file('bad-venues.json', { items: [{}] })],
    ]
    for (const argv of bad) {
      const r = await cli(argv)
      expect(r.code).toBe(2)
      expect(r.calls).toEqual([])
    }
    expect((await cli(['--help'])).code).toBe(0)
  })

  test('matches venues from a file, inside the province only', async () => {
    const venues = await file('venues.json', {
      items: [
        { slug: 'riverside', name: 'Riverside', district: 'Go Vap', province: PROVINCE },
        { slug: 'hilltop', name: 'Hilltop', district: 'Go Vap', province: 'Elsewhere' },
      ],
    })
    const r = (await cli([...RUN, '--venues', venues])).report()
    expect(r.counts.venues).toEqual({ matched: 1, ambiguous: 0, none: 1, known: 2 })
    expect(r.games.map((g) => g.venue)).toEqual([{ slug: 'riverside', confidence: 1 }, null])
  })

  test('matches venues from our own public API, page by page', async () => {
    const r = await cli([...RUN, '--venues', 'https://api.test'], (url) =>
      Response.json(
        url.searchParams.has('cursor')
          ? { items: [summary('hilltop', 'Hilltop')], nextCursor: null }
          : { items: [summary('riverside', 'Riverside')], nextCursor: 'next' },
      ),
    )
    expect(r.report().counts.venues).toEqual({ matched: 2, ambiguous: 0, none: 0, known: 2 })
    expect(r.calls.filter((u) => u.startsWith('https://api.test/venues?'))).toHaveLength(2)
    const down = await cli(
      [...RUN, '--venues', 'https://api.test'],
      () => new Response('', { status: 500 }),
    )
    expect(down.code).toBe(2)
  })

  test('an earlier output can be handed back', async () => {
    const before = (await cli(RUN)).report()
    const previous = await file('previous.json', before)
    const again = await cli([...RUN, '--previous', previous])
    expect(again.code).toBe(0)
    expect(again.report().counts.games).toBe(2)
    expect(again.calls).toHaveLength(2) // both still listed: no page of their own is needed
  })

  test('an early stop is an exit code', async () => {
    const r = await cli([...RUN, '--max-requests', '1'])
    expect(r.code).toBe(1)
    expect(r.report().stopReason).toBe('budget_requests')
  })
})
