/**
 * SEO domain (ADR 0043), pure: slugs, trust bar and indexing policy, digests, paths and tags,
 * placement, area aggregates, JSON-LD, sitemaps and robots.txt, page parts. Property tests
 * cover slug validity and uniqueness, digest order independence and aggregate invariants.
 */
import {
  AreaPage,
  CacheTag,
  type DomainEventParamsOf,
  PROVINCE_IDS,
  RevalidateRequest,
  type FactTrust,
  type PitchType,
  type SourceKind,
} from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  absoluteUrl,
  aggregateAreas,
  alternatesFor,
  alternativeNames,
  areaDigest,
  areaMessages,
  areaNoindexReasons,
  areaPath,
  areaPaths,
  areaTags,
  attributionOf,
  buildAreaJsonLd,
  buildBreadcrumbJsonLd,
  buildVenueJsonLd,
  escapeXml,
  factId,
  factTrust,
  haversineKm,
  hostOf,
  isDisplayed,
  isSlug,
  JSON_LD_MIN_TRUST,
  labelSlugBase,
  nameSlugBase,
  parseSitemapFileName,
  passesJsonLdBar,
  placementColumns,
  placementInputDigest,
  planSitemapFiles,
  planSlugChange,
  renderRobotsTxt,
  renderSitemapIndex,
  renderUrlSet,
  revalidationFor,
  robotsFor,
  ROBOTS_DISALLOW,
  SEO_PAGE_RULES,
  SeoPageRulesSchema,
  sitemapFileName,
  sitemapFileUrl,
  sitemapIndexUrl,
  slugCandidates,
  slugHasBase,
  SLUG_MAX_LENGTH,
  SLUG_RE,
  SOURCE_LICENCES,
  UNPLACED,
  venueMessages,
  venueNoindexReasons,
  venuePageDigest,
  venuePageTags,
  venuePath,
  venuesPerFile,
  verifiedFactIds,
  wardDisplayNames,
  wardSlugOf,
  withPage,
  type AreaVenueInput,
  type SeoEvent,
  type VenuePageDigestInput,
} from '../../src/seo/domain'

const R = SEO_PAGE_RULES
const DAY = 86_400_000
const NOW = new Date('2026-12-10T00:00:00Z')
/** Vietnamese test text from code points (no Vietnamese in source files). */
const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
const isProvince = (id: string): id is (typeof PROVINCE_IDS)[number] =>
  (PROVINCE_IDS as readonly string[]).includes(id)

describe('config', () => {
  test('defaults parse and are what the ADR states', () => {
    expect(SeoPageRulesSchema.parse(SEO_PAGE_RULES)).toEqual(SEO_PAGE_RULES)
    expect(R).toMatchObject({
      slug: { renameCooldownDays: 7 },
      venue: { generatedMinSources: 2 },
      area: { minIndexableVenues: 3 },
      trust: { jsonLdMinConfidence: 0.4 },
      sitemap: { maxUrlsPerFile: 50_000 },
    })
  })
})

describe('slugs', () => {
  test('names fold accents and keep words', () => {
    expect(nameSlugBase(vi('S{e2}n B{f3}ng {110}{1ea1}i H{1ecd}c'), 60)).toBe('san-bong-dai-hoc')
    expect(nameSlugBase('  Pitch   7/11 & Co.  ', 60)).toBe('pitch-7-11-co')
    expect(nameSlugBase('x'.repeat(100), 60)).toHaveLength(60)
  })

  test('labels never give a bare place name', () => {
    expect(labelSlugBase('Lotus Street', 'abc123')).toBe('pitch-lotus-street-abc123')
  })

  test('candidates: base, hash, then numbers; generated skips the hash', () => {
    const c = slugCandidates('san-a', 'venue-1')
    expect(c[0]).toBe('san-a')
    expect(c[1]).toMatch(/^san-a-[0-9a-f]{6}$/)
    expect(c[2]).toBe('san-a-2')
    expect(c).toHaveLength(52)
    const g = slugCandidates('pitch-x-abc123', 'ref', true)
    expect(g.slice(0, 2)).toEqual(['pitch-x-abc123', 'pitch-x-abc123-2'])
    expect(slugCandidates('Not A Slug!', 'v')[0]).toBe('not-a-slug')
  })

  test('slugHasBase: exact, hash and number suffixes only', () => {
    expect(slugHasBase('san-a', 'san-a')).toBe(true)
    expect(slugHasBase('san-a-2', 'san-a')).toBe(true)
    expect(slugHasBase('san-a-1f2e3d', 'san-a')).toBe(true)
    expect(slugHasBase('san-ab', 'san-a')).toBe(false)
    expect(slugHasBase('san-a-arena', 'san-a')).toBe(false)
    expect(slugHasBase('san-a-1234', 'san-a')).toBe(false)
  })

  test('isSlug', () => {
    expect(isSlug('a-b-1')).toBe(true)
    for (const s of ['', '-a', 'a-', 'a--b', 'A', 'a b', 'x'.repeat(SLUG_MAX_LENGTH + 1)]) {
      expect(isSlug(s), s).toBe(false)
    }
  })

  test('planSlugChange: every branch', () => {
    const base = {
      currentSlug: 'old-name',
      currentSince: new Date(NOW.getTime() - 30 * DAY),
      previousNameSource: 'observed' as const,
      name: 'New Name',
      nameSource: 'observed' as const,
      now: NOW,
    }
    expect(planSlugChange({ ...base, nameSource: 'generated' }, R)).toEqual({
      change: false,
      reason: 'generated',
    })
    expect(planSlugChange({ ...base, name: '  ' }, R)).toEqual({
      change: false,
      reason: 'generated',
    })
    expect(planSlugChange({ ...base, currentSlug: 'new-name-3' }, R)).toEqual({
      change: false,
      reason: 'same_base',
    })
    expect(
      planSlugChange({ ...base, previousNameSource: 'generated', currentSince: NOW }, R),
    ).toEqual({
      change: true,
      base: 'new-name',
      reason: 'named',
    })
    expect(planSlugChange({ ...base, currentSince: new Date(NOW.getTime() - 2 * DAY) }, R)).toEqual(
      {
        change: false,
        reason: 'cooldown',
      },
    )
    expect(planSlugChange(base, R)).toEqual({ change: true, base: 'new-name', reason: 'renamed' })
  })

  test('ward slugs', () => {
    expect(wardSlugOf(vi('Ph{1b0}{1edd}ng T{e2}n M{1ef9}'))).toBe('phuong-tan-my')
    expect(wardSlugOf('!!!')).toBeNull()
    expect(wardSlugOf('Venue')).toBe('venue')
  })

  const word = fc.constantFrom(
    'san',
    vi('s{e2}n'),
    vi('{110}{1ea1}i'),
    'A',
    '7',
    vi('Ph{fa}'),
    '&',
    '  ',
    'x'.repeat(40),
  )
  const name = fc.array(word, { minLength: 1, maxLength: 8 }).map((w) => w.join(' '))

  test('property: every candidate is a valid slug of at most 120 characters, all distinct', () => {
    fc.assert(
      fc.property(name, fc.uuid(), fc.boolean(), (n, id, generated) => {
        const c = slugCandidates(nameSlugBase(n, 60), id, generated)
        expect(new Set(c).size).toBe(c.length)
        for (const s of c) {
          expect(SLUG_RE.test(s)).toBe(true)
          expect(s.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH)
        }
      }),
    )
  })

  test('property: a slug round-trips (folding it again changes nothing) and keeps its base', () => {
    fc.assert(
      fc.property(name, (n) => {
        const s = nameSlugBase(n, 60)
        expect(nameSlugBase(s, 60)).toBe(s)
        for (const c of slugCandidates(s, 'id')) expect(slugHasBase(c, s)).toBe(true)
      }),
    )
  })
})

describe('trust and indexing', () => {
  const t = (
    o: Partial<{ confidence: number; supportingSources: number; conflicting: boolean }>,
  ) => ({
    confidence: 0.8,
    supportingSources: 1,
    conflicting: false,
    ...o,
  })

  test('factTrust: conflict first, then verification, then source count', () => {
    expect(factTrust(t({ conflicting: true }), true)).toBe('conflicting')
    expect(factTrust(t({}), true)).toBe('verified')
    expect(factTrust(t({ supportingSources: 2 }), false)).toBe('corroborated')
    expect(factTrust(t({}), false)).toBe('single_source')
  })

  test('verifiedFactIds: a verifying source stating an agreeing value within the window', () => {
    const facts = [
      { field: 'phone' as const, key: '', value: '0901' },
      { field: 'price' as const, key: '7:any', value: 300 },
      { field: 'address' as const, key: '', value: 'A' },
    ]
    const obs = [
      { field: 'phone' as const, factKey: '', value: '0901', observedAt: NOW, verifying: true },
      // Not verifying, too old, other value, in the future: none counts.
      { field: 'address' as const, factKey: '', value: 'A', observedAt: NOW, verifying: false },
      {
        field: 'price' as const,
        factKey: '7:any',
        value: 300,
        observedAt: new Date(NOW.getTime() - 91 * DAY),
        verifying: true,
      },
      { field: 'price' as const, factKey: '7:any', value: 999, observedAt: NOW, verifying: true },
      {
        field: 'address' as const,
        factKey: '',
        value: 'A',
        observedAt: new Date(NOW.getTime() + DAY),
        verifying: true,
      },
      { field: 'phone' as const, factKey: '', value: '0901', observedAt: NOW, verifying: true },
    ]
    expect(verifiedFactIds(facts, obs, NOW, R, (_, a, b) => a === b)).toEqual(['phone'])
    expect(factId('price', '7:any')).toBe('price:7:any')
    expect(factId('phone', null)).toBe('phone')
  })

  test('display floor', () => {
    expect(isDisplayed(t({ confidence: 0.2 }), R)).toBe(true)
    expect(isDisplayed(t({ confidence: 0.19 }), R)).toBe(false)
  })

  test('JSON-LD bar: prices only verified, contact facts corroborated, identity by confidence', () => {
    const all: FactTrust[] = ['conflicting', 'single_source', 'corroborated', 'verified']
    const pass = (field: Parameters<typeof passesJsonLdBar>[0], c = 0.9) =>
      all.filter((tr) => passesJsonLdBar(field, tr, c, R))
    expect(pass('price')).toEqual(['verified'])
    expect(pass('phone')).toEqual(['corroborated', 'verified'])
    expect(pass('name')).toEqual(['single_source', 'corroborated', 'verified'])
    expect(pass('name', 0.3)).toEqual([])
    expect(pass('status')).toEqual([])
    expect(JSON_LD_MIN_TRUST.price).toBe('verified')
  })

  test('venue noindex reasons, in contract order', () => {
    const v = {
      status: 'unverified' as const,
      nameSource: 'observed' as const,
      independentSources: 1,
      hasLocation: true,
      hasAddress: false,
    }
    expect(venueNoindexReasons(v, R)).toEqual([])
    expect(
      venueNoindexReasons(
        { ...v, status: 'possibly_closed', nameSource: 'generated', hasLocation: false },
        R,
      ),
    ).toEqual(['possibly_closed', 'generated_single_source', 'thin'])
    expect(
      venueNoindexReasons({ ...v, nameSource: 'generated', independentSources: 2 }, R),
    ).toEqual([])
    expect(venueNoindexReasons({ ...v, hasLocation: false, hasAddress: true }, R)).toEqual([])
  })

  test('area noindex and robots', () => {
    expect(areaNoindexReasons({ indexableVenues: 2 }, R)).toEqual(['too_few_venues'])
    expect(areaNoindexReasons({ indexableVenues: 3 }, R)).toEqual([])
    expect(robotsFor([])).toEqual({
      index: true,
      follow: true,
      content: 'index,follow',
      reasons: [],
    })
    expect(robotsFor(['thin'])).toMatchObject({
      index: false,
      follow: true,
      content: 'noindex,follow',
    })
  })
})

describe('digests', () => {
  const page: VenuePageDigestInput = {
    slug: 's',
    name: 'N',
    nameSource: 'observed',
    nameLabel: null,
    status: 'unverified',
    location: { lat: 10.123456789, lng: 106.1 },
    facts: [
      {
        field: 'phone',
        key: '',
        value: '1',
        trust: 'single_source',
        lastVerifiedAt: '2026-12-01T10:00:00Z',
      },
      { field: 'price', key: '7:any', value: { a: 1 }, trust: 'verified', lastVerifiedAt: null },
      { field: 'price', key: '5:any', value: { a: 2 }, trust: 'verified', lastVerifiedAt: null },
    ],
    sources: [
      { source: 'osm', count: 1 },
      { source: 'web_page', count: 2 },
    ],
    alternativeNames: ['M'],
  }

  test('property: fact and source order do not matter; content does', () => {
    const d = venuePageDigest(page)
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...page.facts], { minLength: 3 }),
        fc.boolean(),
        (facts, flip) => {
          const sources = flip ? [...page.sources].reverse() : page.sources
          expect(venuePageDigest({ ...page, facts, sources })).toBe(d)
        },
      ),
    )
    expect(venuePageDigest({ ...page, name: 'Other' })).not.toBe(d)
    expect(venuePageDigest({ ...page, facts: page.facts.slice(1) })).not.toBe(d)
    expect(venuePageDigest({ ...page, location: null })).not.toBe(d)
  })

  test('same verification day and sub-metre moves do not change it', () => {
    const d = venuePageDigest(page)
    const facts = page.facts.map((f, i) =>
      i === 0 ? { ...f, lastVerifiedAt: new Date('2026-12-01T23:00:00Z') } : f,
    )
    expect(venuePageDigest({ ...page, facts })).toBe(d)
    expect(venuePageDigest({ ...page, location: { lat: 10.1234568, lng: 106.1 } })).toBe(d)
  })

  test('placement and area digests', () => {
    expect(placementInputDigest('a', null)).toBe(placementInputDigest('a', undefined))
    expect(placementInputDigest('a', null)).not.toBe(placementInputDigest('b', null))
    const v = [
      { id: 'b', digest: '2' },
      { id: 'a', digest: '1' },
    ]
    expect(areaDigest({ numbers: { n: 1 }, venues: v })).toBe(
      areaDigest({ numbers: { n: 1 }, venues: [...v].reverse() }),
    )
    expect(areaDigest({ numbers: { n: 1 }, venues: v })).not.toBe(
      areaDigest({ numbers: { n: 2 }, venues: v }),
    )
  })
})

describe('paths, tags and revalidation', () => {
  test('paths and URLs', () => {
    expect(venuePath('vi', 'san-a')).toBe('/vi/venues/san-a')
    expect(areaPath('en', 'ha-noi')).toBe('/en/pitches/ha-noi')
    expect(areaPath('en', 'ha-noi', 'ba-dinh')).toBe('/en/pitches/ha-noi/ba-dinh')
    expect(withPage('/x', 1)).toBe('/x')
    expect(withPage('/x', 3)).toBe('/x?page=3')
    expect(absoluteUrl('https://a.example/', '/x')).toBe('https://a.example/x')
    expect(absoluteUrl('https://a.example/base', 'x')).toBe('https://a.example/x')
    expect(alternatesFor('https://a.example', (l) => `/${l}/p`)).toEqual([
      { hreflang: 'vi', href: 'https://a.example/vi/p' },
      { hreflang: 'en', href: 'https://a.example/en/p' },
      { hreflang: 'x-default', href: 'https://a.example/vi/p' },
    ])
  })

  test('sitemap file names round-trip; anything else is null', () => {
    for (const f of [
      { kind: 'areas' as const },
      { kind: 'venues' as const, provinceId: 'ha-noi' as const, part: 1 },
      { kind: 'venues' as const, provinceId: 'unknown' as const, part: 12 },
    ]) {
      expect(parseSitemapFileName(sitemapFileName(f), isProvince)).toEqual(f)
    }
    for (const bad of [
      'venues-atlantis-1.xml',
      'venues-ha-noi-0.xml',
      'venues-ha-noi-1.txt',
      'x.xml',
      '../areas.xml',
    ]) {
      expect(parseSitemapFileName(bad, isProvince), bad).toBeNull()
    }
    expect(sitemapIndexUrl('https://a.example')).toBe('https://a.example/sitemap.xml')
    expect(sitemapFileUrl('https://a.example', { kind: 'areas' })).toBe(
      'https://a.example/sitemaps/areas.xml',
    )
  })

  test('tags are valid cache tags; a ward tags its province too', () => {
    const id = '01900000-0000-7000-8000-000000000001'
    const tags = venuePageTags(id, [
      { provinceId: 'ha-noi', wardSlug: 'ba-dinh' },
      { provinceId: 'ha-noi', wardSlug: null },
    ])
    expect(tags).toEqual(['area:ha-noi', 'area:ha-noi:ba-dinh', `venue:${id}`])
    for (const t of tags) expect(CacheTag.safeParse(t).success).toBe(true)
    expect(areaTags({ provinceId: 'hue', wardSlug: null })).toEqual(['area:hue'])
    expect(areaPaths({ provinceId: 'hue', wardSlug: 'x' })).toEqual([
      '/vi/pitches/hue/x',
      '/en/pitches/hue/x',
    ])
  })

  const A = '01900000-0000-7000-8000-00000000000a'
  const B = '01900000-0000-7000-8000-00000000000b'
  const changed = (o: Partial<DomainEventParamsOf<'venue.page_changed'>> = {}): SeoEvent => ({
    code: 'venue.page_changed',
    params: { venueId: A, slug: 'new', previousSlug: null, reasons: ['content'], areas: [], ...o },
  })

  test('revalidationFor: slug changes add both paths; merges the member path; always the sitemap', () => {
    expect(revalidationFor([])).toEqual({ tags: [], paths: [] })
    expect(revalidationFor([changed()])).toEqual({ tags: ['sitemap', `venue:${A}`], paths: [] })
    expect(revalidationFor([changed({ previousSlug: 'old', reasons: ['slug'] })]).paths).toEqual([
      '/en/venues/new',
      '/en/venues/old',
      '/vi/venues/new',
      '/vi/venues/old',
    ])
    const merged: SeoEvent = {
      code: 'venue.merged',
      params: {
        venueId: B,
        slug: 'gone',
        intoVenueId: A,
        intoSlug: 'keep',
        areas: [{ provinceId: 'hue', wardSlug: null }],
      },
    }
    expect(revalidationFor([merged])).toEqual({
      tags: ['area:hue', 'sitemap', `venue:${A}`, `venue:${B}`],
      paths: ['/en/venues/gone', '/vi/venues/gone'],
    })
  })

  test('property: revalidation output is deduplicated, sorted and accepted by the web route', () => {
    const area = fc.record({
      provinceId: fc.constantFrom('ha-noi', 'hue', 'da-nang'),
      wardSlug: fc.option(fc.constantFrom('a', 'b-c'), { nil: null }),
    })
    const ev = fc.oneof(
      fc.record({
        code: fc.constant('venue.page_changed' as const),
        params: fc.record({
          venueId: fc.constantFrom(A, B),
          slug: fc.constantFrom('s-1', 's-2'),
          previousSlug: fc.option(fc.constantFrom('s-1', 's-3'), { nil: null }),
          reasons: fc.constant(['content' as const]),
          areas: fc.array(area, { maxLength: 3 }),
        }),
      }),
      fc.record({
        code: fc.constant('venue.merged' as const),
        params: fc.record({
          venueId: fc.constantFrom(A, B),
          slug: fc.constantFrom('m-1', 'm-2'),
          intoVenueId: fc.constant(A),
          intoSlug: fc.constant('keep'),
          areas: fc.array(area, { maxLength: 3 }),
        }),
      }),
    )
    fc.assert(
      fc.property(fc.array(ev, { minLength: 1, maxLength: 20 }), (events) => {
        const r = revalidationFor(events as SeoEvent[])
        expect(r.tags).toEqual([...new Set(r.tags)].sort())
        expect(r.paths).toEqual([...new Set(r.paths)].sort())
        expect(r.tags).toContain('sitemap')
        expect(RevalidateRequest.safeParse(r).success).toBe(true)
      }),
    )
  })
})

describe('placement', () => {
  test('normalizes the ward; bad answers are unplaced', () => {
    expect(
      placementColumns({ provinceId: 'ha-noi', basis: 'address', ward: '  Ba   Dinh ' }),
    ).toEqual({
      provinceId: 'ha-noi',
      provinceBasis: 'address',
      wardSlug: 'ba-dinh',
      wardName: 'Ba Dinh',
      wardBasis: 'address',
    })
    expect(placementColumns({ provinceId: 'hue', basis: 'location', ward: null })).toMatchObject({
      wardSlug: null,
      wardName: null,
      wardBasis: null,
    })
    // How the ward was found (ADR 0047); an unknown basis counts as the address.
    expect(
      placementColumns({
        provinceId: 'hue',
        basis: 'location',
        ward: 'An Phu',
        wardBasis: 'boundary',
      }),
    ).toMatchObject({ wardSlug: 'an-phu', wardBasis: 'boundary' })
    expect(
      placementColumns({
        provinceId: 'hue',
        basis: 'address',
        ward: 'An Phu',
        wardBasis: 'guess' as 'mapping',
      }),
    ).toMatchObject({ wardBasis: 'address' })
    expect(
      placementColumns({ provinceId: 'hue', basis: 'address', ward: null, wardBasis: 'mapping' }),
    ).toMatchObject({ wardSlug: null, wardBasis: null })
    expect(placementColumns({ provinceId: 'hue', basis: 'location', ward: '...' })).toMatchObject({
      wardSlug: null,
    })
    // The classifier's slug wins when valid (colliding ward names, ADR 0046).
    expect(
      placementColumns({
        provinceId: 'hue',
        basis: 'address',
        ward: 'An Phu',
        wardSlug: 'an-phu-19999',
      }),
    ).toMatchObject({ wardSlug: 'an-phu-19999', wardName: 'An Phu' })
    expect(
      placementColumns({
        provinceId: 'hue',
        basis: 'address',
        ward: 'An Phu',
        wardSlug: 'Not A Slug',
      }),
    ).toMatchObject({ wardSlug: 'an-phu' })
    expect(
      placementColumns({ provinceId: 'hue', basis: 'address', ward: null, wardSlug: 'an-phu' }),
    ).toMatchObject({ wardSlug: null, wardName: null })
    expect(placementColumns(null)).toEqual(UNPLACED)
    expect(
      placementColumns({ provinceId: 'atlantis' as 'hue', basis: 'address', ward: null }),
    ).toEqual(UNPLACED)
  })

  test('ward display name: most common spelling, ties by order', () => {
    const m = wardDisplayNames([
      { provinceId: 'p', wardSlug: 'w', wardName: 'Ba Dinh' },
      { provinceId: 'p', wardSlug: 'w', wardName: 'Ba dinh' },
      { provinceId: 'p', wardSlug: 'w', wardName: 'Ba dinh' },
      { provinceId: 'p', wardSlug: 'x', wardName: 'Xb' },
      { provinceId: 'p', wardSlug: 'x', wardName: 'Xa' },
    ])
    expect(m.get('p/w')).toBe('Ba dinh')
    expect(m.get('p/x')).toBe('Xa')
  })

  test('haversine', () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0)
    expect(haversineKm({ lat: 10, lng: 106 }, { lat: 11, lng: 106 })).toBeCloseTo(111.19, 1)
  })
})

describe('area aggregates', () => {
  const v = (id: string, o: Partial<AreaVenueInput> = {}): AreaVenueInput => ({
    venueId: id,
    provinceId: 'ha-noi',
    wardSlug: 'ba-dinh',
    wardName: 'Ba Dinh',
    indexable: true,
    digest: id,
    location: { lat: 21, lng: 105 },
    pitchTypes: new Set<PitchType>(['7']),
    hourPrice: { amountVnd: 300_000, verified: false },
    ...o,
  })

  test('province and ward rows with counts, prices, centroid and indexability', () => {
    const rows = aggregateAreas(
      [
        v('a'),
        v('b', {
          hourPrice: { amountVnd: 500_000, verified: true },
          pitchTypes: new Set<PitchType>(['5', '7']),
          location: { lat: 22, lng: 106 },
        }),
        v('c', {
          wardSlug: null,
          wardName: null,
          indexable: false,
          hourPrice: null,
          location: null,
        }),
        v('d', { provinceId: 'hue', wardSlug: null, wardName: null }),
      ],
      R,
    )
    expect(rows.map((r) => `${r.provinceId}/${r.wardSlug}`)).toEqual([
      'ha-noi/',
      'ha-noi/ba-dinh',
      'hue/',
    ])
    const [province, ward, hue] = rows
    expect(province).toMatchObject({
      kind: 'province',
      wardName: '',
      venueCount: 3,
      indexableVenueCount: 2,
      pitches5: 1,
      pitches7: 3,
      priceMinVnd: 300_000,
      priceMaxVnd: 500_000,
      priceVenues: 2,
      priceVerifiedVenues: 1,
      centroidLat: 21.5,
      centroidLng: 105.5,
      indexable: false,
    })
    expect(ward).toMatchObject({ kind: 'ward', wardName: 'Ba Dinh', venueCount: 2 })
    expect(hue).toMatchObject({ venueCount: 1, priceMinVnd: 300_000, indexable: false })
    const none = aggregateAreas([v('x', { hourPrice: null, location: null })], R)[0]!
    expect(none).toMatchObject({ priceMinVnd: null, priceMaxVnd: null, centroidLat: null })
  })

  test('property: province counts cover their wards; order does not change any row', () => {
    const venue = fc.record({
      id: fc.uuid(),
      province: fc.constantFrom('ha-noi', 'hue'),
      ward: fc.option(fc.constantFrom('a', 'b'), { nil: null }),
      indexable: fc.boolean(),
      price: fc.option(fc.integer({ min: 50_000, max: 2_000_000 }), { nil: null }),
    })
    fc.assert(
      fc.property(fc.uniqueArray(venue, { selector: (x) => x.id, maxLength: 30 }), (list) => {
        const input = list.map((x) =>
          v(x.id, {
            provinceId: x.province,
            wardSlug: x.ward,
            wardName: x.ward,
            indexable: x.indexable,
            hourPrice: x.price === null ? null : { amountVnd: x.price, verified: false },
          }),
        )
        const rows = aggregateAreas(input, R)
        expect(aggregateAreas([...input].reverse(), R)).toEqual(rows)
        for (const p of rows.filter((r) => r.kind === 'province')) {
          const wards = rows.filter((r) => r.kind === 'ward' && r.provinceId === p.provinceId)
          expect(wards.reduce((s, w) => s + w.venueCount, 0)).toBeLessThanOrEqual(p.venueCount)
          for (const w of wards) {
            if (w.priceMinVnd !== null) expect(w.priceMinVnd).toBeGreaterThanOrEqual(p.priceMinVnd!)
            expect(w.indexableVenueCount).toBeLessThanOrEqual(p.indexableVenueCount)
          }
          expect(p.indexable).toBe(p.indexableVenueCount >= R.area.minIndexableVenues)
        }
      }),
    )
  })
})

describe('JSON-LD', () => {
  const fact = (
    field: Parameters<typeof passesJsonLdBar>[0],
    value: unknown,
    trust: FactTrust = 'corroborated',
    confidence = 0.9,
  ) => ({
    field,
    key: null,
    value,
    trust,
    confidence,
  })

  test('venue: trusted facts only; prices only when verified', () => {
    const ld = buildVenueJsonLd(
      {
        url: 'https://a.example/vi/venues/s',
        name: 'Arena',
        alternativeNames: ['Arena Two'],
        facts: [
          fact('address', ' 1 Street '),
          fact('location', { lat: 10, lng: 106 }),
          fact('phone', '0901', 'single_source'),
          fact('website', 'https://arena.example'),
          fact('opening_hours', [
            { days: [0, 6, 9], open: '06:00', close: '24:00' },
            { days: 'x', open: '1', close: '2' },
          ]),
          fact('price', { amountVnd: 300_000, unit: 'hour' }, 'verified'),
          fact('price', { amountVnd: 500_000, unit: 'hour' }, 'verified'),
          fact('price', { amountVnd: 900_000, unit: 'hour' }, 'corroborated'),
          fact('price', { amountVnd: 100_000, unit: 'match' }, 'verified'),
        ],
      },
      R,
    )
    expect(ld).toMatchObject({
      '@type': 'SportsActivityLocation',
      '@id': 'https://a.example/vi/venues/s#venue',
      name: 'Arena',
      alternateName: ['Arena Two'],
      address: { streetAddress: '1 Street', addressCountry: 'VN' },
      geo: { latitude: 10, longitude: 106 },
      sameAs: ['https://arena.example'],
      openingHoursSpecification: [
        { dayOfWeek: ['Sunday', 'Saturday'], opens: '06:00', closes: '23:59' },
      ],
    })
    expect(ld.telephone).toBeUndefined()
    expect(ld.priceRange).toMatch(/300.*500/)
    expect(String(ld.priceRange)).not.toMatch(/900/)
    const one = buildVenueJsonLd(
      {
        url: 'u',
        name: null,
        alternativeNames: ['x'],
        facts: [fact('price', { amountVnd: 1000, unit: 'hour' }, 'verified')],
      },
      R,
    )
    expect(one.name).toBeUndefined()
    expect(one.alternateName).toBeUndefined()
    expect(one.priceRange).not.toContain(' - ')
    const bare = buildVenueJsonLd(
      {
        url: 'u',
        name: 'n',
        alternativeNames: [],
        facts: [fact('website', 'ftp://x'), fact('location', { lat: 'x' })],
      },
      R,
    )
    expect(bare.sameAs).toBeUndefined()
    expect(bare.geo).toBeUndefined()
  })

  test('area and breadcrumbs', () => {
    const ld = buildAreaJsonLd({
      url: 'https://a.example/vi/pitches/hue',
      name: 'Hue',
      centroid: { lat: 16, lng: 107 },
      totalVenues: 12,
      venueUrls: ['u1', 'u2'],
      firstPosition: 31,
    })
    expect(ld).toMatchObject({
      '@type': 'CollectionPage',
      name: 'Hue',
      about: { '@type': 'Place', name: 'Hue', geo: { latitude: 16 } },
      mainEntity: {
        numberOfItems: 12,
        itemListElement: [{ position: 31, url: 'u1' }, { position: 32 }],
      },
    })
    const nameless = buildAreaJsonLd({
      url: 'u',
      name: null,
      centroid: null,
      totalVenues: 0,
      venueUrls: [],
      firstPosition: 1,
    })
    expect(nameless.name).toBeUndefined()
    expect((nameless.about as Record<string, unknown>).geo).toBeUndefined()
    expect(
      buildBreadcrumbJsonLd([
        { name: 'A', url: 'ua' },
        { name: 'B', url: 'ub' },
      ]).itemListElement,
    ).toEqual([
      { '@type': 'ListItem', position: 1, name: 'A', item: 'ua' },
      { '@type': 'ListItem', position: 2, name: 'B', item: 'ub' },
    ])
  })
})

describe('sitemaps and robots', () => {
  test('escaping and rendering', () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;',
    )
    const idx = renderSitemapIndex([
      { loc: 'https://a.example/sitemaps/areas.xml', lastmod: '2026-12-01T00:00:00Z' },
      { loc: 'https://a.example/x?a=1&b=2', lastmod: null },
    ])
    expect(idx).toContain('<lastmod>2026-12-01T00:00:00.000Z</lastmod>')
    expect(idx).toContain('x?a=1&amp;b=2</loc></sitemap>')
    expect(renderSitemapIndex([])).toContain(
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</sitemapindex>',
    )
    const set = renderUrlSet([
      {
        loc: 'https://a.example/vi/venues/s',
        lastmod: NOW,
        alternates: [{ hreflang: 'en', href: 'https://a.example/en/venues/s' }],
      },
    ])
    expect(set).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"')
    expect(set).toContain(
      '<xhtml:link rel="alternate" hreflang="en" href="https://a.example/en/venues/s"/>',
    )
    expect(renderUrlSet([])).toContain('</urlset>')
  })

  test('file plan: areas first, provinces sorted, parts by size; at least one venue per file', () => {
    expect(venuesPerFile(50_000, 2)).toBe(25_000)
    expect(venuesPerFile(1, 2)).toBe(1)
    expect(
      planSitemapFiles(
        [
          { provinceId: 'hue', venues: 3, lastmod: null },
          { provinceId: 'ha-noi', venues: 2, lastmod: null },
          { provinceId: 'ca-mau', venues: 0, lastmod: null },
        ],
        2,
      ).map(sitemapFileName),
    ).toEqual(['areas.xml', 'venues-ha-noi-1.xml', 'venues-hue-1.xml', 'venues-hue-2.xml'])
  })

  test('robots: private app areas in every locale; sitemap line optional', () => {
    const txt = renderRobotsTxt('https://a.example')
    expect(txt).toContain('Disallow: /api/')
    expect(txt).toContain('Disallow: /vi/dashboard')
    expect(txt).toContain('Disallow: /en/settings')
    expect(txt).toContain('Sitemap: https://a.example/sitemap.xml')
    expect(txt).not.toContain('/venues')
    expect(renderRobotsTxt('https://a.example', { sitemap: false })).not.toContain('Sitemap:')
    expect(renderRobotsTxt('https://a.example', { disallow: ['/x'] })).toContain('Disallow: /x\n')
    expect(ROBOTS_DISALLOW.length).toBeGreaterThan(10)
  })
})

describe('page parts', () => {
  test('every source kind has a licence entry; OSM and geocoder carry ODbL', () => {
    expect(SOURCE_LICENCES.osm).toMatchObject({
      license: 'ODbL-1.0',
      licenseUrl: 'https://www.openstreetmap.org/copyright',
    })
    expect(SOURCE_LICENCES.geocoder.license).toBe('ODbL-1.0')
    expect(SOURCE_LICENCES.osm.notice).toContain('OpenStreetMap contributors')
  })

  test('hosts and attribution', () => {
    expect(hostOf('https://WWW.Example.com/a')).toBe('example.com')
    expect(hostOf('node/1')).toBeNull()
    expect(hostOf('http://')).toBeNull()
    const refs: { source: SourceKind; sourceRef: string }[] = [
      { source: 'osm', sourceRef: 'node/1' },
      { source: 'directory_site', sourceRef: 'https://b.example/1' },
      { source: 'directory_site', sourceRef: 'https://a.example/2' },
      { source: 'directory_site', sourceRef: 'https://a.example/3' },
      { source: 'facebook_page', sourceRef: 'https://facebook.com/x' },
    ]
    expect(attributionOf(refs)).toEqual([
      expect.objectContaining({
        source: 'directory_site',
        count: 3,
        hosts: ['a.example', 'b.example'],
        license: null,
      }),
      expect.objectContaining({ source: 'facebook_page', count: 1, hosts: [] }),
      expect.objectContaining({
        source: 'osm',
        count: 1,
        labelKey: 'SeoPages.sources.osm',
        license: 'ODbL-1.0',
      }),
    ])
  })

  test('alternative names: one spelling per name, not the display name, most used first, five at most', () => {
    expect(
      alternativeNames('Arena', [
        'Arena',
        'ARENA',
        'Lotus',
        'lotus',
        'Lotus',
        'Other',
        42,
        '',
        'x'.repeat(201),
        'N1',
        'N2',
        'N3',
        'N4',
      ]),
    ).toEqual(['Lotus', 'N1', 'N2', 'N3', 'N4'])
  })

  test('messages: real names, generated labels, areas', () => {
    expect(venueMessages({ name: 'Arena', nameLabel: null }, 2)).toEqual({
      title: { key: 'SeoPages.venue.title', params: { name: 'Arena' } },
      description: { key: 'SeoPages.venue.description', params: { name: 'Arena', sources: 2 } },
    })
    expect(
      venueMessages({ name: '', nameLabel: { key: 'nearStreet', params: { place: 'Lotus' } } }, 1)
        .title,
    ).toEqual({
      key: 'SeoPages.venue.titleGenerated.nearStreet',
      params: { place: 'Lotus' },
    })
    expect(areaMessages('ward', 'Ba Dinh', 4, 2).title).toEqual({
      key: 'SeoPages.area.wardTitle',
      params: { ward: 'Ba Dinh', count: 4, page: 2 },
    })
    expect(areaMessages('ward', null, 4, 1).description.params).toEqual({ ward: '', count: 4 })
    expect(areaMessages('province', null, 9, 1).description).toEqual({
      key: 'SeoPages.area.provinceDescription',
      params: { count: 9 },
    })
  })

  test('the AreaPage schema accepts the message refs core builds', () => {
    expect(
      AreaPage.shape.seo.shape.title.safeParse(areaMessages('province', null, 1, 1).title).success,
    ).toBe(true)
  })
})
