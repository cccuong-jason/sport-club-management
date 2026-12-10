import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  brandLabel,
  corroborateField,
  corroborateVenue,
  groupIndependent,
  mirrorLinks,
  organisationIndex,
  registrableDomain,
  siteLinksFromPhones,
  siteOfFamily,
  venueOrganisations,
  type CorroborationObservation,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-10T00:00:00Z')
const PHONE = '+84901234567'
const OTHER = '+84907654321'

let seq = 0
const o = (
  p: Partial<CorroborationObservation> &
    Pick<CorroborationObservation, 'field' | 'value' | 'source' | 'sourceRef'>,
): CorroborationObservation => ({
  id: `o${String(++seq).padStart(4, '0')}`,
  factKey: '',
  observedAt: new Date('2026-12-01T00:00:00Z'),
  ...p,
})

describe('sites and brands', () => {
  test.each([
    ['bongban.com.vn', 'bongban.com.vn'],
    ['www.bongban.com.vn', 'bongban.com.vn'],
    ['phui.bongdaplus.vn', 'bongdaplus.vn'],
    ['m.example.com', 'example.com'],
    ['shop.example.co.uk', 'example.co.uk'],
    ['san-a.blogspot.com', 'san-a.blogspot.com'],
    ['x.san-a.blogspot.com', 'san-a.blogspot.com'],
    ['shop.myharavan.com', 'shop.myharavan.com'],
    ['BongBan.COM.VN.', 'bongban.com.vn'],
  ])('%s -> %s', (host, site) => expect(registrableDomain(host)).toBe(site))

  test('no site for an IP, a bare label or a port', () => {
    expect(registrableDomain('127.0.0.1')).toBeNull()
    expect(registrableDomain('localhost')).toBeNull()
    expect(registrableDomain('[::1]')).toBeNull()
  })

  test('brand labels, none for platform tenants', () => {
    expect(brandLabel('foo.com.vn')).toBe('foo')
    expect(brandLabel('foo.vn')).toBe('foo')
    expect(brandLabel('san-a.blogspot.com')).toBeNull()
  })

  test('only web and directory families have a site', () => {
    expect(siteOfFamily('web_page:phui.bongdaplus.vn')).toBe('bongdaplus.vn')
    expect(siteOfFamily('directory_site:www.toplist.vn')).toBe('toplist.vn')
    expect(siteOfFamily('osm:way/1')).toBeNull()
    expect(siteOfFamily('facebook:page:123')).toBeNull()
    expect(siteOfFamily('player_report:user:u1')).toBeNull()
    expect(siteOfFamily('web_page:localhost')).toBeNull()
  })
})

describe('organisationIndex', () => {
  test('sub-domains, brands across suffixes and source kinds of one site are one organisation', () => {
    const idx = organisationIndex()
    const org = idx.orgOf('web_page:phui.bongdaplus.vn')
    expect(org).not.toBeNull()
    expect(idx.orgOf('web_page:bongdaplus.vn')).toBe(org)
    expect(idx.orgOf('directory_site:bongdaplus.com.vn')).toBe(org)
    expect(idx.orgOf('web_page:other.vn')).not.toBe(org)
    expect(idx.orgOf('osm:node/1')).toBeNull()
  })

  test('platform tenants stay apart', () => {
    const idx = organisationIndex()
    expect(idx.orgOf('web_page:san-a.blogspot.com')).not.toBe(
      idx.orgOf('web_page:san-b.blogspot.com'),
    )
  })

  test('owner groups and links join sites; unrelated sites stay apart', () => {
    const idx = organisationIndex({
      groups: [['bongban.com.vn', 'www.bongro.com.vn']],
      links: [{ a: 'x.vn', b: 'y.com', reason: 'site_phone' }],
    })
    expect(idx.orgOf('web_page:bongban.com.vn')).toBe(idx.orgOf('web_page:bongro.com.vn'))
    expect(idx.orgOf('web_page:x.vn')).toBe(idx.orgOf('directory_site:y.com'))
    expect(idx.orgOf('web_page:x.vn')).not.toBe(idx.orgOf('web_page:bongban.com.vn'))
  })

  test('links to unparseable hosts and groups of one site change nothing', () => {
    const idx = organisationIndex({
      groups: [['localhost', 'a.vn']],
      links: [{ a: '127.0.0.1', b: 'b.vn', reason: 'site_phone' }],
    })
    expect(idx.orgOf('web_page:a.vn')).not.toBe(idx.orgOf('web_page:b.vn'))
  })

  test('with() adds links without changing the original', () => {
    const base = organisationIndex()
    const more = base.with([{ a: 'a.vn', b: 'b.vn', reason: 'mirror' }])
    expect(more.orgOf('web_page:a.vn')).toBe(more.orgOf('web_page:b.vn'))
    expect(base.orgOf('web_page:a.vn')).not.toBe(base.orgOf('web_page:b.vn'))
    // Brands of the base still hold in the child.
    expect(more.orgOf('web_page:a.com.vn')).toBe(more.orgOf('web_page:b.vn'))
  })

  test('keys do not depend on the order of links (property)', () => {
    const sites = ['a.vn', 'b.vn', 'c.com', 'd.com.vn', 'e.net']
    const link = fc.record({
      a: fc.constantFrom(...sites),
      b: fc.constantFrom(...sites),
      reason: fc.constant('site_phone' as const),
    })
    fc.assert(
      fc.property(fc.array(link, { maxLength: 8 }), (links) => {
        const x = organisationIndex({ links })
        const y = organisationIndex({ links: [...links].reverse() })
        for (const s of sites) {
          for (const t of sites) {
            const same = (i: typeof x) => i.orgOf(`web_page:${s}`) === i.orgOf(`web_page:${t}`)
            expect(same(x)).toBe(same(y))
          }
        }
      }),
    )
  })
})

describe('siteLinksFromPhones', () => {
  const opts = { minVenues: 2, minShare: 0.5 }

  test('two sites printing one hotline for most of their venues are one organisation', () => {
    const links = siteLinksFromPhones(
      [
        { family: 'web_page:bupsenxanh.com.vn', phone: '0901 234 567', venues: 5 },
        { family: 'web_page:www.bupsenxanh.vn', phone: '+84901234567', venues: 3 },
        { family: 'web_page:other.vn', phone: '0907654321', venues: 4 },
      ],
      [
        { family: 'web_page:bupsenxanh.com.vn', venues: 5 },
        { family: 'web_page:www.bupsenxanh.vn', venues: 3 },
        { family: 'web_page:other.vn', venues: 4 },
      ],
      opts,
    )
    expect(links).toEqual([
      { a: 'bupsenxanh.com.vn', b: 'bupsenxanh.vn', reason: 'site_phone', phone: PHONE },
    ])
  })

  test("a directory listing a chain's three pitches does not join the chain's own site", () => {
    const links = siteLinksFromPhones(
      [
        { family: 'directory_site:thegioithethao.vn', phone: PHONE, venues: 3 },
        { family: 'web_page:chain.vn', phone: PHONE, venues: 3 },
      ],
      [
        { family: 'directory_site:thegioithethao.vn', venues: 49 },
        { family: 'web_page:chain.vn', venues: 3 },
      ],
      opts,
    )
    expect(links).toEqual([])
  })

  test('a number on one venue only is not a site phone; bad rows are skipped', () => {
    expect(
      siteLinksFromPhones(
        [
          { family: 'web_page:a.vn', phone: PHONE, venues: 1 },
          { family: 'web_page:b.vn', phone: PHONE, venues: 1 },
          { family: 'osm:way/1', phone: PHONE, venues: 9 },
          { family: 'web_page:c.vn', phone: 'not a number', venues: 9 },
        ],
        [],
        opts,
      ),
    ).toEqual([])
  })

  test('three sites on one hotline: each joins the first, once', () => {
    const rows = ['c.vn', 'a.vn', 'b.vn'].map((h) => ({
      family: `web_page:${h}`,
      phone: PHONE,
      venues: 2,
    }))
    const links = siteLinksFromPhones(
      [...rows, ...rows.map((r) => ({ ...r, phone: OTHER }))],
      [],
      opts,
    )
    expect(links.map((l) => `${l.a}|${l.b}`)).toEqual(['a.vn|b.vn', 'a.vn|c.vn'])
  })
})

describe('mirrorLinks', () => {
  const page = (host: string, path: string, value: string, source = 'web_page') => ({
    source,
    sourceRef: `https://${host}${path}`,
    field: 'phone',
    value,
  })

  test('two web sites serving one path with one number are mirrors', () => {
    expect(
      mirrorLinks([
        page('bongro.com.vn', '/tham-san-futsal/', '0901234567'),
        page('bongban.com.vn', '/Tham-San-Futsal', '+84901234567'),
      ]),
    ).toEqual([{ a: 'bongban.com.vn', b: 'bongro.com.vn', reason: 'mirror' }])
  })

  test('not mirrors: other numbers, other paths, home pages, directories, other fields', () => {
    expect(
      mirrorLinks([
        page('a.vn', '/san', PHONE),
        page('b.vn', '/san', OTHER),
        page('c.vn', '/san-c', PHONE),
        page('d.vn', '/', PHONE),
        page('e.vn', '', PHONE),
        page('f.vn', '/dir', PHONE, 'directory_site'),
        page('g.vn', '/dir', PHONE, 'directory_site'),
        { source: 'web_page', sourceRef: 'https://h.vn/san', field: 'name', value: 'San' },
        { source: 'web_page', sourceRef: 'not a url', field: 'phone', value: PHONE },
        { source: 'web_page', sourceRef: 'ftp://i.vn/san', field: 'phone', value: PHONE },
        page('j.vn', '/san', 'n/a'),
      ]),
    ).toEqual([])
  })
})

describe('independence with organisations', () => {
  const sister = (host: string) =>
    o({ field: 'phone', value: PHONE, source: 'web_page', sourceRef: `https://${host}/p` })

  test('sister sites by owner group, brand or mirror are one witness', () => {
    const groups = organisationIndex({ groups: [['bongban.com.vn', 'bongro.com.vn']] })
    const obs = [
      o({
        field: 'phone',
        value: PHONE,
        source: 'web_page',
        sourceRef: 'https://bongban.com.vn/a',
      }),
      o({ field: 'phone', value: PHONE, source: 'web_page', sourceRef: 'https://bongro.com.vn/b' }),
    ]
    expect(corroborateField('phone', '', obs, NOW)!.verdict).toBe('corroborated')
    expect(corroborateField('phone', '', obs, NOW, undefined, groups.orgOf)!.verdict).toBe(
      'single_source',
    )
    expect(
      corroborateVenue([sister('foo.vn'), sister('foo.com.vn')], NOW).find(
        (v) => v.field === 'phone',
      )!.verdict,
    ).toBe('single_source')
    expect(
      corroborateVenue([sister('bongban.com.vn'), sister('bongro.com.vn')], NOW).find(
        (v) => v.field === 'phone',
      )!,
    ).toMatchObject({ verdict: 'single_source', families: 1 })
  })

  test('independent sites and a directory still corroborate', () => {
    const v = corroborateVenue(
      [
        o({ field: 'phone', value: PHONE, source: 'web_page', sourceRef: 'https://a.vn/p1' }),
        o({ field: 'phone', value: PHONE, source: 'web_page', sourceRef: 'https://b.vn/p2' }),
        o({
          field: 'phone',
          value: PHONE,
          source: 'directory_site',
          sourceRef: 'https://thegioithethao.vn/p',
        }),
      ],
      NOW,
      { organisations: organisationIndex({ groups: [['a.vn', 'b.vn']] }) },
    )
    expect(v.find((x) => x.field === 'phone')).toMatchObject({
      verdict: 'corroborated',
      families: 2,
    })
  })

  test('the organisation key never adds witnesses (property)', () => {
    const hosts = ['a.vn', 'a.com.vn', 'b.vn', 'c.vn', 'x.blogspot.com', 'y.blogspot.com']
    const item = fc.record({
      source: fc.constantFrom('web_page' as const, 'directory_site' as const, 'osm' as const),
      host: fc.constantFrom(...hosts),
      path: fc.constantFrom('/p', '/q', '/'),
    })
    const link = fc.record({
      a: fc.constantFrom(...hosts),
      b: fc.constantFrom(...hosts),
      reason: fc.constant('site_phone' as const),
    })
    fc.assert(
      fc.property(
        fc.array(item, { minLength: 1, maxLength: 8 }),
        fc.array(link, { maxLength: 4 }),
        (items, links) => {
          const obs = items.map((i) => ({
            source: i.source,
            sourceRef: i.source === 'osm' ? `way/${i.host}${i.path}` : `https://${i.host}${i.path}`,
            field: 'phone' as const,
            value: PHONE,
          }))
          const without = groupIndependent(obs).length
          const idx = venueOrganisations(obs, organisationIndex({ links }))
          const withOrgs = groupIndependent(obs, idx.orgOf).length
          expect(withOrgs).toBeLessThanOrEqual(without)
          expect(withOrgs).toBeGreaterThanOrEqual(1)
        },
      ),
    )
  })
})
