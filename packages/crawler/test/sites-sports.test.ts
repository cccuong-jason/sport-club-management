import { describe, expect, test } from 'vitest'
import { findArea, loadAreas, type Area } from '../src/area'
import { parseAddress } from '../src/normalize/address'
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

describe('sporta', () => {
  const from = (url: string, name: string) => detail('sporta', `https://www.sporta.vn${url}`, name)

  test('reads every former province of an area and the district others share', async () => {
    const list = site('sporta-listing')
    const { paths, r } = await discover('sporta', findArea(areas, 'an-giang')!, (p) =>
      p === '/san-the-thao/an-giang' ? list : p.includes('page=2') ? '<html></html>' : null,
    )
    expect(paths).toEqual([
      '/san-the-thao/an-giang',
      '/san-the-thao/an-giang?page=2',
      '/san-the-thao/kien-giang',
      '/san-the-thao/tay-ninh/chau-thanh',
    ])
    expect(r.refs).toHaveLength(3)
  })

  test('takes the sport from the page, and no phone number: the site shows it after sign-in', () => {
    const { clean, r } = from('/san/san-bong-chuyen-thay-giao', 'sporta-detail')
    expect(clean).not.toMatch(/0903111222|description/)
    const c = r.candidates[0]!
    expect(values(c, 'phone')).toEqual([])
    expect(values(c, 'sport')).toEqual([{ sport: 'volleyball', attr: 'offered', value: true }])
    expect(values(c, 'location')).toMatchObject([{ lat: 9.9510214, lng: 106.2647295 }])
    // 05:00-24:00 is what the site writes when nobody gave hours.
    expect(values(c, 'opening_hours')).toEqual([])
    expect(SITE_PARSERS.sporta!.sanitize!(clean)).toBe(clean)
  })

  test('a district name of several provinces: the pin counts, the province does not', () => {
    const { clean, r } = from('/san/san-bong-da-mini-can-dang', 'sporta-detail-shared-district')
    const [address] = values(r.candidates[0]!, 'address') as string[]
    expect(parseAddress(address!).provinceId).toBeNull()
    const noPin = clean.replace(/"geo":\{[^}]*\},?/, '')
    const doc = stored({
      source: 'directory_site',
      sourceRef: 'https://www.sporta.vn/san/x',
      url: 'https://www.sporta.vn/san/x',
      kind: 'html',
      contentType: 'text/html',
      bytes: new TextEncoder().encode(noPin),
      httpStatus: 200,
      fetchedAt: now().toISOString(),
      publishedAt: null,
    })
    expect(adapter('sporta').map(doc)!.skipped).toEqual(['ambiguous_district'])
  })

  describe('a pin that cannot be the venue', () => {
    const page = (street: string, lat: number, lng: number) => {
      const ld = {
        '@type': 'SportsActivityLocation',
        name: 'San bong Hoa Mai',
        address: { streetAddress: street, addressLocality: '', addressRegion: '' },
        geo: { '@type': 'GeoCoordinates', latitude: lat, longitude: lng },
      }
      const url = 'https://www.sporta.vn/san/x'
      const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`
      return adapter('sporta').map(
        stored({
          source: 'directory_site',
          sourceRef: url,
          url,
          kind: 'html',
          contentType: 'text/html',
          bytes: new TextEncoder().encode(html),
          httpStatus: 200,
          fetchedAt: now().toISOString(),
          publishedAt: null,
        }),
      )!
    }

    test('the spot the site gives to many venues is no pin; the address stays', () => {
      const r = page('12 Le Loi, Ha Noi', 21.02451, 105.84118)
      expect(values(r.candidates[0]!, 'location')).toEqual([])
      expect(values(r.candidates[0]!, 'address')).toHaveLength(1)
      expect(page('12 Le Loi', 21.02451, 105.84118).skipped).toEqual(['ambiguous_district'])
    })

    test('a page whose province is far from its pin is not read', () => {
      const quangNgai = [15.1114, 108.7943] as const
      expect(page('12 Le Loi, Yen Bai', ...quangNgai).skipped).toEqual(['pin_contradicts_address'])
      // A district name alone is a guess, so the pin stands.
      expect(page('12 Le Loi, Dong Da', ...quangNgai).candidates).toHaveLength(1)
      expect(page('12 Le Loi, Quang Ngai', ...quangNgai).candidates).toHaveLength(1)
    })

    test('a district and a pin that agree give the address its province', () => {
      const of = (lat: number, lng: number) =>
        values(page('12 Le Loi, Hoang Mai', lat, lng).candidates[0]!, 'address')[0] as string
      expect(parseAddress(of(20.98, 105.86)).provinceId).toBe('ha-noi')
      expect(of(20.98, 105.86)).not.toBe('12 Le Loi, Hoang Mai')
      expect(of(15.1114, 108.7943)).toBe('12 Le Loi, Hoang Mai')
    })
  })
})

describe('alodatlich', () => {
  test('lists a province page by page', async () => {
    const list = site('alodatlich-listing')
    const { paths, r } = await discover('alodatlich', findArea(areas, 'ca-mau')!, (p) =>
      p === '/ca-mau' ? list : '<html></html>',
    )
    expect(paths).toEqual(['/ca-mau', '/ca-mau?page=2'])
    expect(r.refs).toHaveLength(3)
  })

  test('robots.txt still applies to this source, whatever permission it has', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nAllow: /\n\nUser-agent: *\nDisallow: /ca-mau')
        : html(site('alodatlich-listing')),
    )
    const ctx = { http: testHttp(f), area: findArea(areas, 'ca-mau')!, now, keywords: [] }
    await expect(
      adapter('alodatlich').discover(ctx as unknown as DiscoverContext),
    ).rejects.toMatchObject({ code: 'robots_disallowed' })
  })

  test('robots.txt is read once for all jobs of a source, and again after a failure', async () => {
    let robots = 0
    const f = fakeFetch((url) => {
      if (!url.endsWith('/robots.txt')) return html('<html></html>')
      robots++
      return new Response('User-agent: *\nAllow: /', { status: robots === 1 ? 503 : 200 })
    })
    const source = adapter('alodatlich')
    // Every job has its own request function.
    const job = () =>
      source.discover({
        http: testHttp(f),
        area: findArea(areas, 'ca-mau')!,
        now,
        keywords: [],
      } as unknown as DiscoverContext)
    await expect(job()).rejects.toMatchObject({ retryable: true })
    await job()
    await job()
    expect(robots).toBe(2)
  })

  test('reads sports, courts and the pin', () => {
    const { clean, r } = detail(
      'alodatlich',
      'https://alodatlich.com/dia-diem/x',
      'alodatlich-detail',
    )
    const c = r.candidates[0]!
    expect(values(c, 'sport')).toEqual([
      { sport: 'basketball', attr: 'offered', value: true },
      { sport: 'basketball', attr: 'courts', value: 1 },
      { sport: 'pickleball', attr: 'offered', value: true },
      { sport: 'pickleball', attr: 'courts', value: 2 },
    ])
    expect(values(c, 'location')).toMatchObject([{ lat: 10.7112805, lng: 106.7374258 }])
    expect(clean).not.toMatch(/maps\.app|description/)
    expect(SITE_PARSERS.alodatlich!.sanitize!(clean)).toBe(clean)
  })
})

describe('onto', () => {
  test('keeps the venues of the area out of the national lists', async () => {
    const list = site('onto-listing')
    const { paths, r } = await discover('onto', findArea(areas, 'ha-noi')!, (p) =>
      p === '/san/pickleball' ? list : null,
    )
    expect(paths).toHaveLength(7)
    expect(r.refs).toHaveLength(2)
    expect(r.skipped).toEqual(['outside_area', 'outside_area', 'outside_area'])
  })

  test('reads the sports the page states; "from X an hour" is not a price', () => {
    const url =
      'https://onto.vn/field-booking/fc81adf2-e2c9-4117-827d-65b503b35d7a/the-dropzone-pickleball'
    const c = detail('onto', url, 'onto-detail').r.candidates[0]!
    expect(values(c, 'sport')).toEqual([{ sport: 'pickleball', attr: 'offered', value: true }])
    expect(values(c, 'location')).toHaveLength(1)
    expect(values(c, 'price')).toEqual([])
  })
})
