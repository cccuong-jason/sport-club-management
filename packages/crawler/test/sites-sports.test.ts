import { describe, expect, test } from 'vitest'
import { findArea, loadAreas, type Area } from '../src/area'
import { loadRegistryConfig } from '../src/registry'
import { directoryAdapter } from '../src/sources/directory'
import type { DiscoverContext, FetchRef } from '../src/sources/types'
import { SITE_PARSERS } from '../src/sites'
import { fakeFetch, fixture, html, now, stored, testHttp } from './helpers'

const areas = loadAreas()
const hcm = findArea(areas, 'ho-chi-minh-city')!
const d7 = findArea(areas, 'hcmc-district-7')!
const hue = findArea(areas, 'hue')!
const def = (id: string) => loadRegistryConfig().sources.find((s) => s.id === id)!
const adapter = (id: string) =>
  directoryAdapter(def(id), { respectRobots: true, robotsAgent: 'test-crawler' })
const site = (name: string) => fixture(`sites/${name}.html`)

async function discover(
  id: string,
  area: Area,
  page: (path: string) => string | null,
  cursor: unknown = null,
) {
  const f = fakeFetch((url) => {
    const u = new URL(url)
    const body = u.pathname === '/robots.txt' ? null : page(u.pathname + u.search)
    return body === null ? new Response('', { status: 404 }) : html(body)
  })
  const checkpoints: { cursor: unknown; found: FetchRef[] }[] = []
  const ctx: DiscoverContext = {
    http: testHttp(f),
    area,
    province: area.province ? findArea(areas, area.province) : null,
    cell: null,
    unit: null,
    keywords: [],
    now,
    cursor,
    checkpoint: async (c, found) => void checkpoints.push({ cursor: c, found }),
  }
  const r = await adapter(id).discover(ctx)
  const paths = f.calls
    .map((c) => new URL(c.url))
    .filter((u) => u.pathname !== '/robots.txt')
    .map((u) => u.pathname + u.search)
  return { r, paths, checkpoints }
}

const detail = (id: string, url: string, name: string) => {
  const clean = SITE_PARSERS[id]!.sanitize!(site(name))
  const doc = stored({
    source: 'directory_site',
    sourceRef: url,
    url,
    kind: 'html',
    contentType: 'text/html',
    bytes: new TextEncoder().encode(clean),
    httpStatus: 200,
    fetchedAt: now().toISOString(),
    publishedAt: null,
  })
  return { clean, r: adapter(id).map(doc)! }
}
const values = (c: { observations: { field: string; value: unknown }[] }, field: string) =>
  c.observations.filter((o) => o.field === field).map((o) => o.value)

describe('zidosport', () => {
  test('lists each sport of a province, page by page; a missing list is no error', async () => {
    const list = site('zidosport-listing-hcm')
    const { r, paths, checkpoints } = await discover('zidosport', hcm, (p) =>
      p === '/vi/venues/badminton/ho-chi-minh'
        ? list
        : p.startsWith('/vi/venues/badminton/')
          ? list.replace('page=2', 'x')
          : null,
    )
    expect(paths.slice(0, 3)).toEqual([
      '/vi/venues/badminton/ho-chi-minh',
      '/vi/venues/badminton/ho-chi-minh?page=2',
      '/vi/venues/pickleball/ho-chi-minh',
    ])
    expect(r.refs[0]!.url).toBe('https://zidosport.com/vi/venues/san-cau-long-tao-dan.html')
    expect(checkpoints.map((c) => c.cursor)).toEqual([
      { list: 0, page: 2 },
      { list: 1, page: 1 },
    ])
  })
  test('a district reads its own lists; a province the site does not cover asks nothing', async () => {
    const d = await discover('zidosport', d7, () => null)
    expect(d.paths[0]).toBe('/vi/venues/badminton/ho-chi-minh/quan-7')
    const none = await discover('zidosport', hue, () => null)
    expect(none.paths).toEqual([])
    expect(none.r.skipped).toEqual(['area_not_listed'])
  })
  test('reads the structured data and stores nobody', () => {
    const { clean, r } = detail(
      'zidosport',
      'https://zidosport.com/vi/venues/a.html',
      'zidosport-detail',
    )
    expect(clean).not.toMatch(/Sigma|Omega/)
    const c = r.candidates[0]!
    expect(values(c, 'phone')).toEqual(['+84903111222'])
    expect(values(c, 'sport')).toEqual([{ sport: 'badminton', attr: 'offered', value: true }])
    expect(values(c, 'opening_hours')).toEqual([
      [{ days: [0, 1, 2, 3, 4, 5, 6], open: '05:00', close: '23:59' }],
    ])
    expect(values(c, 'location')).toHaveLength(1)
    expect(new Set(c.observations.map((o) => o.extractor))).toEqual(new Set(['site-zidosport-v1']))
  })
})

describe('pickleballplus', () => {
  test('finds the lists of a province and its former ones, then the venue pages', async () => {
    const list = site('pickleballplus-listing')
    const { r, paths } = await discover('pickleballplus', hcm, (p) =>
      p === '/tim-kiem-san' ? list : list.replace('?page=2', ''),
    )
    expect(paths).toEqual([
      '/tim-kiem-san',
      '/tim-kiem-san/thanh-pho-ho-chi-minh-it1400',
      '/tim-kiem-san/tinh-binh-duong-it1397',
    ])
    expect(new Set(r.refs.map((x) => x.url))).toEqual(
      new Set(['https://pickleballplus.vn/san-tap/87', 'https://pickleballplus.vn/san-tap/169']),
    )
  })
  test('reads walk-in prices, courts and cover; the owner and reviewers are not stored', () => {
    const { clean, r } = detail(
      'pickleballplus',
      'https://pickleballplus.vn/san-tap/87',
      'pickleballplus-detail',
    )
    expect(clean).not.toMatch(/Sigma|Omega/)
    const c = r.candidates[0]!
    expect(values(c, 'price')).toMatchObject([
      { sport: 'pickleball', dayType: 'weekday', from: '06:00', to: '16:00', amountVnd: 140_000 },
      { sport: 'pickleball', dayType: 'weekday', from: '16:00', to: '23:00', amountVnd: 180_000 },
      { sport: 'pickleball', dayType: 'weekend', from: '06:00', to: '23:00', amountVnd: 180_000 },
    ])
    expect(values(c, 'sport')).toEqual([
      { sport: 'pickleball', attr: 'offered', value: true },
      { sport: 'pickleball', attr: 'courts', value: 4 },
      { sport: 'pickleball', attr: 'cover', value: 'covered' },
    ])
    expect(values(c, 'parking')).toEqual([true])
  })
})
