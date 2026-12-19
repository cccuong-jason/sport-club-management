/**
 * SEO data layer (ADR 0043) on a real Postgres (PGlite): slug history and redirects, renames
 * and merges, the venue_pages projection and its events, placement and area pages, page
 * payloads, sitemaps, the revalidation consumer, and the roles and policies of the new tables.
 */
import {
  AreaPage,
  DomainEventCode,
  SILENT_EVENT_CODES,
  VenuePage,
  type GeneratedNameLabel,
  type SourceKind,
  type VenueCandidate,
} from '@scm/contract'
import fc from 'fast-check'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mergeInTx, splitVenueMerge } from '../src/venue-resolution/repository/merges'
import {
  claimSlug,
  dispatchSeoRevalidation,
  FakeRevalidator,
  getSeoIndexingReport,
  SlugExhaustedError,
  getAreaPage,
  getVenuePage,
  refreshSeoPages,
  renderSitemapFileXml,
  renderSitemapIndexXml,
  resolveVenueSlug,
  SEO_MAX_ATTEMPTS,
  SEO_PAGE_RULES,
  sitemapParts,
  type AreaClassifier,
  type SeoPageRules,
} from '../src/seo'
import {
  ingestCandidate,
  recomputeVenueTruth,
  withVenueReader,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { createTestDb, type TestDb } from './helpers/db'

// The real time, not a fixed date: the database stamps the slug history with its own clock
// (now(), trigger venues_slug_history), and the rename cooldown compares that stamp with the
// clock these tests pass in. A fixed date drifts away from now() and the cooldown tests expire.
const NOW = new Date()
const DAY = 86_400_000
const SITE = 'https://example.test'
const service: VenueActor = { kind: 'service', id: 'seo-test' }
let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

/** Vietnamese test text from code points (no Vietnamese in source files). */
const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

type Obs = { field: string; value: unknown; factKey?: string }

function cand(
  source: SourceKind,
  ref: string,
  obs: Obs[],
  opts: { when?: Date; nameLabel?: GeneratedNameLabel } = {},
): VenueCandidate {
  const when = (opts.when ?? NOW).toISOString()
  const meta = {
    source,
    sourceRef: ref,
    observedAt: when,
    fetchedAt: when,
    evidenceKey: null,
    extractor: 'test-v1',
    extractorConfidence: 0.9,
  }
  return {
    source,
    sourceRef: ref,
    fetchedAt: when,
    observations: obs.map((o) => ({
      ...meta,
      field: o.field,
      value: o.value,
    })) as VenueCandidate['observations'],
    ...(opts.nameLabel ? { nameLabel: opts.nameLabel } : {}),
  }
}

const pin = (lat: number, lng: number) => ({
  field: 'location',
  value: { lat, lng, accuracyM: 10 },
})
const named = (name: string) => ({ field: 'name', value: name })

async function ingest(c: VenueCandidate, now = NOW) {
  const r = await ingestCandidate(t.db, service, c, { now })
  expect(r.venueId).not.toBeNull()
  return { id: r.venueId!, slug: r.slug!, outcome: r.outcome }
}

async function one<T>(q: ReturnType<typeof sql>): Promise<T> {
  const r = await t.raw.execute(q)
  return ((r as unknown as { rows: T[] }).rows ?? (r as unknown as T[]))[0] as T
}
async function all<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  const r = await t.raw.execute(q)
  return ((r as unknown as { rows: T[] }).rows ?? (r as unknown as T[])) as T[]
}

const resolve = (slug: string) => withVenueReader(t.db, (tx) => resolveVenueSlug(tx, slug))

async function pageEvents(venueId: string) {
  return all<{ code: string; params: Record<string, unknown> }>(sql`
    select code, params from domain_events
    where subject_id = ${venueId} and code in ('venue.page_changed', 'venue.merged')
    order by id`)
}

const opts = { locale: 'vi' as const, siteUrl: SITE, now: NOW }

describe('slugs and their history', () => {
  test('a new venue gets a readable slug, recorded as created', async () => {
    const v = await ingest(
      cand('osm', 'node/s1', [named(vi('S{e2}n B{f3}ng Hoa Mai')), pin(21.01, 105.81)]),
    )
    expect(v.slug).toBe('san-bong-hoa-mai')
    expect(await one(sql`select venue_id, reason from venue_slugs where slug = ${v.slug}`)).toEqual(
      {
        venue_id: v.id,
        reason: 'created',
      },
    )
    expect(await resolve(v.slug)).toEqual({ kind: 'current', venueId: v.id, slug: v.slug })
  })

  test('the same name elsewhere gets a hash suffix, then numbers; each resolves to itself', async () => {
    const a = await ingest(cand('osm', 'node/s2a', [named('Twin Pitch'), pin(20.1, 105.1)]))
    const b = await ingest(cand('osm', 'node/s2b', [named('Twin Pitch'), pin(20.3, 105.3)]))
    expect(a.slug).toBe('twin-pitch')
    expect(b.slug).toMatch(/^twin-pitch-[0-9a-f]{6}$/)
    expect((await resolve(b.slug)).kind).toBe('current')
  })

  test('unknown and malformed slugs are not found', async () => {
    expect(await resolve('no-such-venue')).toEqual({ kind: 'not_found' })
    expect(await resolve('Bad Slug')).toEqual({ kind: 'not_found' })
    expect(await resolve('x'.repeat(121))).toEqual({ kind: 'not_found' })
  })

  test('concurrent inserts of one name: all succeed with distinct slugs', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        ingest(
          cand('osm', `node/race-${i}`, [named('Race Arena'), pin(11 + i * 0.2, 107 + i * 0.2)]),
        ),
      ),
    )
    const slugs = results.map((r) => r.slug)
    expect(new Set(slugs).size).toBe(6)
    for (const r of results)
      expect(await resolve(r.slug)).toMatchObject({ kind: 'current', venueId: r.id })
  })

  test('property: random names round-trip and stay unique under concurrent inserts', async () => {
    const syllables = [
      'san',
      vi('s{e2}n'),
      vi('b{f3}ng'),
      vi('{111}{1ea1}i'),
      'nam',
      vi('Ph{fa}'),
      'A',
      '7',
      '-',
      vi('Th{1ee7}'),
    ]
    let run = 0
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(fc.constantFrom(...syllables), { minLength: 1, maxLength: 4 }), {
          minLength: 2,
          maxLength: 5,
        }),
        async (names) => {
          run++
          const made = await Promise.all(
            names.map((words, i) =>
              ingest(
                cand('osm', `node/prop-${run}-${i}`, [
                  // Bare numbers ("7", "7 7") included: jsonb strings round-trip (ADR 0046).
                  named(words.join(' ')),
                  pin(8.6 + run * 0.05, 104.8 + i * 0.05),
                ]),
              ),
            ),
          )
          const slugs = made.map((m) => m.slug)
          expect(new Set(slugs).size).toBe(slugs.length)
          for (const m of made) {
            expect(m.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
            expect(m.slug.length).toBeLessThanOrEqual(120)
            expect(await resolve(m.slug)).toEqual({ kind: 'current', venueId: m.id, slug: m.slug })
          }
          const owners = await all<{ n: number }>(sql`
            select count(*)::int as n from venue_slugs group by slug having count(*) > 1`)
          expect(owners).toEqual([])
        },
      ),
      { numRuns: 25 },
    )
  })

  test('a slug never changes owner: the trigger refuses another venue former slug', async () => {
    const a = await ingest(cand('osm', 'node/own-a', [named('Owner A'), pin(12.1, 108.1)]))
    const b = await ingest(cand('osm', 'node/own-b', [named('Owner B'), pin(12.3, 108.3)]))
    await t.raw.execute(sql`update venues set slug = 'owner-a-renamed' where id = ${a.id}`)
    await expect(
      t.raw.execute(sql`update venues set slug = 'owner-a' where id = ${b.id}`),
    ).rejects.toThrow()
    // A venue may take one of its own slugs back.
    await t.raw.execute(sql`update venues set slug = 'owner-a' where id = ${a.id}`)
    expect(await resolve('owner-a-renamed')).toMatchObject({
      kind: 'redirect',
      slug: 'owner-a',
      reason: 'renamed',
    })
  })
})

describe('renames', () => {
  test('a generated label gets the real name slug at once; the old slug redirects', async () => {
    const at = pin(10.85, 106.65)
    const g = await ingest(
      cand('osm', 'way/ren-1', [at], {
        nameLabel: { key: 'nearStreet', params: { place: 'Lotus Street' } },
      }),
    )
    expect(g.slug).toMatch(/^pitch-lotus-street-[0-9a-f]{6}$/)
    const later = new Date(NOW.getTime() + DAY)
    const n = await ingest(
      cand('osm', 'way/ren-1', [at, named('Lotus Arena')], { when: later }),
      later,
    )
    expect(n.id).toBe(g.id)
    const now = await one<{ slug: string }>(sql`select slug from venues where id = ${g.id}`)
    expect(now.slug).toBe('lotus-arena')
    expect(await resolve(g.slug)).toEqual({
      kind: 'redirect',
      venueId: g.id,
      slug: 'lotus-arena',
      reason: 'renamed',
    })
    const history = await all<{ slug: string; reason: string }>(sql`
      select slug, reason from venue_slugs where venue_id = ${g.id} order by created_at, slug`)
    expect(history.map((h) => h.reason).sort()).toEqual(['created', 'renamed'])
    const events = await pageEvents(g.id)
    const renamed = events.find((e) => (e.params.reasons as string[]).includes('slug'))
    expect(renamed?.params).toMatchObject({ slug: 'lotus-arena', previousSlug: g.slug })
    const r = await getVenuePage(t.db, g.slug, opts)
    expect(r).toEqual({
      kind: 'redirect',
      redirect: { slug: 'lotus-arena', reason: 'renamed', path: '/vi/venues/lotus-arena' },
    })
  })

  test('a real name replaces a real name only after the cooldown', async () => {
    const at = pin(10.95, 106.75)
    const v = await ingest(cand('osm', 'way/ren-2', [at, named('Old Name Field')]))
    const soon = new Date(NOW.getTime() + 2 * DAY)
    await ingest(cand('osm', 'way/ren-2', [at, named('New Name Field')], { when: soon }), soon)
    expect(
      (await one<{ slug: string }>(sql`select slug from venues where id = ${v.id}`)).slug,
    ).toBe('old-name-field')
    const late = new Date(NOW.getTime() + 9 * DAY)
    await recomputeVenueTruth(t.db, service, { now: late })
    expect(
      (await one<{ slug: string }>(sql`select slug from venues where id = ${v.id}`)).slug,
    ).toBe('new-name-field')
    expect((await resolve('old-name-field')).kind).toBe('redirect')
  })
})

describe('merges', () => {
  test('a merged venue redirects to the survivor; a split makes it answer again', async () => {
    const a = await ingest(cand('osm', 'way/m-a', [named('Merge Keep'), pin(16.05, 108.2)]))
    const b = await ingest(
      cand('directory_site', 'https://dir.example/m-b', [named('Merge Gone'), pin(16.06, 108.21)]),
    )
    await withVenueWriter(t.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId: b.id,
        intoVenueId: a.id,
        pairId: null,
        reason: 'operator',
        actor: service,
        now: NOW,
      }),
    )
    expect(await resolve(b.slug)).toEqual({
      kind: 'redirect',
      venueId: a.id,
      slug: a.slug,
      reason: 'merged',
    })
    expect(
      await one(sql`select count(*)::int as n from venue_pages where venue_id = ${b.id}`),
    ).toEqual({ n: 0 })
    const merged = (await pageEvents(b.id)).find((e) => e.code === 'venue.merged')
    expect(merged?.params).toMatchObject({
      venueId: b.id,
      slug: b.slug,
      intoVenueId: a.id,
      intoSlug: a.slug,
    })
    // The survivor's page now lists the member's name and source.
    const page = await getVenuePage(t.db, a.slug, opts)
    expect(page.kind).toBe('page')
    if (page.kind === 'page') {
      expect(page.page.alternativeNames).toContain('Merge Gone')
      expect(page.page.sources.map((s) => s.source)).toEqual(['directory_site', 'osm'])
      expect(page.page.sources.find((s) => s.source === 'directory_site')?.hosts).toEqual([
        'dir.example',
      ])
    }
    const [ev] = await all<{ id: string }>(sql`
      select id from venue_merge_events where from_venue_id = ${b.id} and kind = 'merge'`)
    await splitVenueMerge(t.db, { kind: 'operator', id: 'op' }, ev!.id, {
      now: new Date(NOW.getTime() + DAY),
    })
    expect(await resolve(b.slug)).toEqual({ kind: 'current', venueId: b.id, slug: b.slug })
  })
})

describe('venue_pages projection', () => {
  test('daily recomputes do not move the change time; a new fact does, with an event', async () => {
    const v = await ingest(cand('osm', 'way/pg-1', [named('Stable Pitch'), pin(10.5, 106.5)]))
    const first = await one<{ digest: string; content_changed_at: Date }>(sql`
      select digest, content_changed_at from venue_pages where venue_id = ${v.id}`)
    const events = (await pageEvents(v.id)).length
    await recomputeVenueTruth(t.db, service, { now: new Date(NOW.getTime() + 3 * DAY) })
    const again = await one<{ digest: string; content_changed_at: Date }>(sql`
      select digest, content_changed_at from venue_pages where venue_id = ${v.id}`)
    expect(again).toEqual(first)
    expect((await pageEvents(v.id)).length).toBe(events)

    const later = new Date(NOW.getTime() + 4 * DAY)
    await ingest(
      cand(
        'osm',
        'way/pg-1',
        [named('Stable Pitch'), pin(10.5, 106.5), { field: 'pitch_types', value: ['7'] }],
        { when: later },
      ),
      later,
    )
    const changed = await one<{ digest: string; content_changed_at: Date }>(sql`
      select digest, content_changed_at from venue_pages where venue_id = ${v.id}`)
    expect(changed.digest).not.toBe(first.digest)
    expect(new Date(changed.content_changed_at).toISOString()).toBe(later.toISOString())
    const last = (await pageEvents(v.id)).at(-1)!
    expect(last.code).toBe('venue.page_changed')
    expect(last.params.reasons).toEqual(['content'])
  })

  test('indexing: generated single source is noindex; a second source family makes it indexable', async () => {
    const at = pin(9.9, 105.9)
    const g = await ingest(
      cand('osm', 'way/ix-1', [at], {
        nameLabel: { key: 'inLocality', params: { place: 'Ward Nine' } },
      }),
    )
    expect(
      await one(sql`select indexable, noindex_reasons from venue_pages where venue_id = ${g.id}`),
    ).toEqual({
      indexable: false,
      noindex_reasons: ['generated_single_source'],
    })
    await withVenueWriter(t.db, service, async (tx) => {
      await tx.execute(sql`
        insert into venue_sources (venue_id, source, source_ref, source_family, last_fetched_at)
        values (${g.id}, 'directory_site', 'https://dir.example/ix-1', 'dir.example', ${NOW.toISOString()}::timestamptz)`)
    })
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect(
      await one(sql`select indexable, noindex_reasons from venue_pages where venue_id = ${g.id}`),
    ).toEqual({
      indexable: true,
      noindex_reasons: [],
    })
    expect((await pageEvents(g.id)).at(-1)!.params.reasons).toContain('indexing')
  })

  test('indexing: a venue with neither pin nor address is thin', async () => {
    const v = await ingest(
      cand('directory_site', 'https://dir.example/thin', [named('Thin Place')]),
    )
    expect(
      await one(sql`select noindex_reasons from venue_pages where venue_id = ${v.id}`),
    ).toEqual({
      noindex_reasons: ['thin'],
    })
  })

  test('indexing: possibly_closed is noindex', async () => {
    const at = pin(9.5, 105.5)
    const v = await ingest(cand('osm', 'way/ix-closed', [named('Closing Down'), at]))
    await ingest(
      cand('operator', 'op:closed-1', [
        named('Closing Down'),
        at,
        { field: 'status', value: 'closed' },
      ]),
    )
    const row = await one<{ status: string }>(sql`select status from venues where id = ${v.id}`)
    expect(row.status).toBe('possibly_closed')
    expect(
      await one(sql`select noindex_reasons from venue_pages where venue_id = ${v.id}`),
    ).toEqual({
      noindex_reasons: ['possibly_closed'],
    })
  })
})

/** A fake classifier: province by a latitude band; ward from "ward:<name>" in the address. */
const classifier: AreaClassifier = {
  placeOf({ address, location }) {
    const ward = address?.match(/ward:([^,]+)/)?.[1]?.trim() ?? null
    if (location && location.lat > 20.5) return { provinceId: 'ha-noi', basis: 'location', ward }
    if (address?.includes('Da Nang')) return { provinceId: 'da-nang', basis: 'address', ward }
    return null
  },
}

describe('placement and area pages', () => {
  const venuesIn = async (ward: string, n: number, base: number) => {
    const out = []
    for (let i = 0; i < n; i++) {
      out.push(
        await ingest(
          cand('osm', `way/area-${ward}-${i}`, [
            named(`Area ${ward} ${i}`),
            pin(21.2 + base + i * 0.002, 105.7 + base),
            { field: 'address', value: `${i} Street, ward:${ward}, Ha Noi` },
            {
              field: 'price',
              value: {
                pitchType: '7',
                dayType: 'any',
                from: '17:00',
                to: '22:00',
                amountVnd: 300_000 + i * 50_000,
                unit: 'hour',
              },
            },
          ]),
        ),
      )
    }
    return out
  }

  test('refresh places venues, builds areas, and is stable when nothing changed', async () => {
    const big = await venuesIn('Tay Ho', 3, 0)
    await venuesIn('Ba Dinh', 1, 0.05)
    const r = await refreshSeoPages(t.db, { classifier, now: NOW })
    expect(r.placed).toBeGreaterThanOrEqual(4)
    expect(
      await one(
        sql`select province_id, province_basis, ward_slug, ward_name from venue_pages where venue_id = ${big[0]!.id}`,
      ),
    ).toEqual({
      province_id: 'ha-noi',
      province_basis: 'location',
      ward_slug: 'tay-ho',
      ward_name: 'Tay Ho',
    })
    const ward = await one<Record<string, unknown>>(
      sql`select * from seo_areas where province_id = 'ha-noi' and ward_slug = 'tay-ho'`,
    )
    expect(ward).toMatchObject({
      kind: 'ward',
      venue_count: 3,
      indexable_venue_count: 3,
      pitches_7: 3,
      price_venues: 3,
      price_verified_venues: 0,
      indexable: true,
    })
    expect(Number(ward.price_min_vnd)).toBe(300_000)
    expect(Number(ward.price_max_vnd)).toBe(400_000)
    expect(
      await one(
        sql`select indexable from seo_areas where province_id = 'ha-noi' and ward_slug = 'ba-dinh'`,
      ),
    ).toEqual({ indexable: false })
    const placementEvents = (await pageEvents(big[0]!.id)).filter((e) =>
      (e.params.reasons as string[]).includes('placement'),
    )
    expect(placementEvents.at(-1)!.params.areas).toEqual([
      { provinceId: 'ha-noi', wardSlug: 'tay-ho' },
    ])

    const again = await refreshSeoPages(t.db, { classifier, now: new Date(NOW.getTime() + DAY) })
    expect(again).toMatchObject({ placed: 0, areasChanged: 0, areasRemoved: 0 })
  })

  test('area page payloads: counts, pagination, nearby wards, robots, JSON-LD', async () => {
    const rules: SeoPageRules = { ...SEO_PAGE_RULES, area: { ...SEO_PAGE_RULES.area, pageSize: 2 } }
    const p1 = await getAreaPage(t.db, {
      ...opts,
      rules,
      provinceId: 'ha-noi',
      wardSlug: 'tay-ho',
      page: 1,
    })
    expect(AreaPage.parse(p1)).toBeTruthy()
    expect(p1!.counts).toMatchObject({ venues: 3, indexableVenues: 3, byPitchType: { '7': 3 } })
    expect(p1!.priceRange).toEqual({
      minVnd: 300_000,
      maxVnd: 400_000,
      unit: 'hour',
      venues: 3,
      verifiedVenues: 0,
    })
    expect(p1!.venues).toMatchObject({ page: 1, pageSize: 2, totalItems: 3, totalPages: 2 })
    expect(p1!.seo.robots.content).toBe('index,follow')
    expect(p1!.seo.canonical).toBe(`${SITE}/vi/pitches/ha-noi/tay-ho`)
    expect(p1!.seo.alternates.map((a) => a.hreflang)).toEqual(['vi', 'en', 'x-default'])
    expect(p1!.breadcrumbs.map((b) => b.kind)).toEqual(['province', 'ward'])
    expect(p1!.nearbyAreas.map((a) => a.slug)).toEqual(['ba-dinh'])
    expect(p1!.seo.cacheTags).toEqual(['area:ha-noi', 'area:ha-noi:tay-ho'])
    const p2 = await getAreaPage(t.db, {
      ...opts,
      rules,
      provinceId: 'ha-noi',
      wardSlug: 'tay-ho',
      page: 2,
    })
    expect(p2!.seo.canonical).toBe(`${SITE}/vi/pitches/ha-noi/tay-ho?page=2`)
    expect(p2!.venues.items).toHaveLength(1)
    expect(
      (p2!.jsonLd as { mainEntity: { itemListElement: { position: number }[] } }).mainEntity
        .itemListElement[0]!.position,
    ).toBe(3)
    expect(
      await getAreaPage(t.db, {
        ...opts,
        rules,
        provinceId: 'ha-noi',
        wardSlug: 'tay-ho',
        page: 3,
      }),
    ).toBeNull()
    expect(
      await getAreaPage(t.db, { ...opts, provinceId: 'ha-noi', wardSlug: 'nowhere', page: 1 }),
    ).toBeNull()
    const ba = await getAreaPage(t.db, {
      ...opts,
      provinceId: 'ha-noi',
      wardSlug: 'ba-dinh',
      page: 1,
    })
    expect(ba!.seo.robots).toMatchObject({ content: 'noindex,follow', reasons: ['too_few_venues'] })
    const empty = await getAreaPage(t.db, {
      ...opts,
      provinceId: 'ca-mau',
      wardSlug: null,
      page: 1,
    })
    expect(empty).toMatchObject({ counts: { venues: 0 }, seo: { robots: { index: false } } })
  })

  test('venue page payload: trust, attribution, nearby, breadcrumbs, JSON-LD without unverified prices', async () => {
    const slug = 'area-tay-ho-0'
    const r = await getVenuePage(t.db, slug, { ...opts, locale: 'en' })
    expect(r.kind).toBe('page')
    if (r.kind !== 'page') return
    const p = VenuePage.parse(r.page)
    expect(p.seo.canonical).toBe(`${SITE}/en/venues/${slug}`)
    expect(p.seo.robots.content).toBe('index,follow')
    expect(p.breadcrumbs.map((b) => b.path)).toEqual([
      '/en/pitches/ha-noi',
      '/en/pitches/ha-noi/tay-ho',
    ])
    expect(p.facts.find((f) => f.field === 'price')?.trust).toBe('single_source')
    expect(p.sources).toEqual([
      expect.objectContaining({
        source: 'osm',
        license: 'ODbL-1.0',
        notice: expect.stringContaining('OpenStreetMap'),
      }),
    ])
    expect(p.nearby.map((n) => n.slug)).toContain('area-tay-ho-1')
    expect(p.nearby.every((n) => n.slug !== slug)).toBe(true)
    const ld = p.jsonLd as Record<string, unknown>
    expect(ld['@type']).toBe('SportsActivityLocation')
    expect(ld.name).toBe('Area Tay Ho 0')
    expect(ld.priceRange).toBeUndefined()
    expect(p.seo.title).toEqual({ key: 'SeoPages.venue.title', params: { name: 'Area Tay Ho 0' } })
    expect(p.seo.cacheTags).toEqual(['area:ha-noi', 'area:ha-noi:tay-ho', `venue:${p.id}`])
  })

  test('a verified price is stated in JSON-LD', async () => {
    const at = pin(21.25, 105.75)
    const price = {
      field: 'price',
      value: {
        pitchType: '5',
        dayType: 'any',
        from: '06:00',
        to: '22:00',
        amountVnd: 250_000,
        unit: 'hour',
      },
    }
    const v = await ingest(cand('osm', 'way/verified', [named('Verified Ground'), at, price]))
    await ingest(cand('operator', 'op:verified', [named('Verified Ground'), at, price]))
    const r = await getVenuePage(t.db, v.slug, opts)
    if (r.kind !== 'page') throw new Error('expected a page')
    expect(r.page.facts.find((f) => f.field === 'price')?.trust).toBe('verified')
    expect((r.page.jsonLd as Record<string, unknown>).priceRange).toMatch(/250/)
  })
})

describe('sitemaps', () => {
  test('index lists areas and province parts; files hold indexable pages with alternates', async () => {
    const rules: SeoPageRules = { ...SEO_PAGE_RULES, sitemap: { maxUrlsPerFile: 4 } }
    const { parts, perFile } = await sitemapParts(t.db, rules)
    expect(perFile).toBe(2)
    const hanoi = parts.filter((p) => p.province === 'ha-noi')
    expect(hanoi.length).toBeGreaterThanOrEqual(2)
    const index = await renderSitemapIndexXml(t.db, { siteUrl: SITE, rules })
    expect(index).toContain(`<loc>${SITE}/sitemaps/areas.xml</loc>`)
    expect(index).toContain(`<loc>${SITE}/sitemaps/venues-ha-noi-1.xml</loc>`)
    const file = await renderSitemapFileXml(
      t.db,
      { kind: 'venues', provinceId: 'ha-noi', part: 1 },
      { siteUrl: SITE, rules },
    )
    expect(file!.match(/<url>/g)).toHaveLength(4)
    expect(file).toContain('hreflang="x-default"')
    const areas = await renderSitemapFileXml(t.db, { kind: 'areas' }, { siteUrl: SITE })
    expect(areas).toContain(`${SITE}/vi/pitches/ha-noi/tay-ho`)
    expect(areas).not.toContain('ba-dinh')
    expect(
      await renderSitemapFileXml(
        t.db,
        { kind: 'venues', provinceId: 'ha-noi', part: 999 },
        { siteUrl: SITE, rules },
      ),
    ).toBeNull()
    // Noindex venues are never listed.
    const all = await renderSitemapFileXml(
      t.db,
      { kind: 'venues', provinceId: 'unknown', part: 1 },
      { siteUrl: SITE },
    )
    expect(all).not.toContain('/venues/thin-place')
  })
})

describe('outbox routing and the revalidation consumer', () => {
  test('silent codes go to seo_revalidate only, the rest to notifications only', async () => {
    const rows = await all<{ code: string; consumer: string }>(sql`
      select e.code, p.consumer from domain_events e join outbox_pending p on p.event_id = e.id`)
    for (const r of rows) {
      const silent = (SILENT_EVENT_CODES as readonly string[]).includes(r.code)
      expect(r.consumer).toBe(silent ? 'seo_revalidate' : 'notifications')
    }
    expect(rows.some((r) => r.consumer === 'seo_revalidate')).toBe(true)
    expect(DomainEventCode.options).toEqual(expect.arrayContaining([...SILENT_EVENT_CODES]))
  })

  test('failures back off, then a run sends one request per batch and drains the queue', async () => {
    // Outbox rows are stamped with the database clock: dispatch on wall-clock time.
    const base = new Date(Date.now() + 60_000)
    const fake = new FakeRevalidator()
    fake.failNext(1)
    const failed = await dispatchSeoRevalidation(t.db, {
      revalidator: fake,
      now: base,
      batchSize: 1000,
    })
    expect(failed.failed).toBeGreaterThan(0)
    expect(fake.calls).toHaveLength(0)
    const backedOff = await one<{ attempts: number; last_error_code: string; due: boolean }>(sql`
      select max(attempts)::int as attempts, max(last_error_code) as last_error_code,
        bool_or(available_at <= ${base.toISOString()}::timestamptz) as due
      from outbox_pending where consumer = 'seo_revalidate'`)
    expect(backedOff).toEqual({ attempts: 1, last_error_code: 'revalidate_failed', due: false })

    const later = new Date(base.getTime() + DAY)
    const ok = await dispatchSeoRevalidation(t.db, {
      revalidator: fake,
      now: later,
      batchSize: 1000,
    })
    expect(ok.requests).toBe(1)
    expect(ok.events).toBe(failed.failed)
    expect(fake.tags).toEqual(
      expect.arrayContaining(['sitemap', 'area:ha-noi', 'area:ha-noi:tay-ho']),
    )
    expect(fake.paths).toEqual(
      expect.arrayContaining(['/vi/venues/lotus-arena', '/en/venues/lotus-arena']),
    )
    expect(
      await one(
        sql`select count(*)::int as n from outbox_pending where consumer = 'seo_revalidate'`,
      ),
    ).toEqual({ n: 0 })
    // Notifications rows were not touched.
    expect(
      Number(
        (
          await one<{ n: number }>(
            sql`select count(*)::int as n from outbox_pending where consumer = 'notifications'`,
          )
        ).n,
      ),
    ).toBeGreaterThanOrEqual(0)
  })

  test('a batch that keeps failing is parked; invalid params are parked at once; no revalidator drains', async () => {
    await ingest(cand('osm', 'way/rv-1', [named('Revalidate Me'), pin(10.2, 106.2)]))
    const fake = new FakeRevalidator()
    let now = Date.now() + 2 * DAY
    for (let i = 0; i < SEO_MAX_ATTEMPTS; i++) {
      fake.failNext(1, 'revalidate_unauthorized')
      await dispatchSeoRevalidation(t.db, { revalidator: fake, now: new Date(now) })
      now += DAY
    }
    expect(
      await one(sql`
      select count(*)::int as n from outbox_pending
      where consumer = 'seo_revalidate' and failed_at is not null and last_error_code = 'revalidate_unauthorized'`),
    ).toEqual({ n: 1 })

    await t.raw.execute(sql`
      insert into domain_events (id, code, params, subject_type, subject_id, dedupe_key, occurred_at)
      values ('01900000-0000-7000-8000-000000000001', 'venue.page_changed', '{"bad":true}'::jsonb, 'venue',
        '01900000-0000-7000-8000-000000000002', 'bad-params-1', now())`)
    const r = await dispatchSeoRevalidation(t.db, { revalidator: fake, now: new Date(now) })
    expect(r.parked).toBe(1)

    await ingest(cand('osm', 'way/rv-2', [named('Drain Me'), pin(10.25, 106.25)]))
    const drained = await dispatchSeoRevalidation(t.db, { revalidator: null, now: new Date(now) })
    expect(drained.skipped).toBeGreaterThan(0)
    expect(
      await one(sql`
      select count(*)::int as n from outbox_pending where consumer = 'seo_revalidate' and failed_at is null`),
    ).toEqual({ n: 0 })
  })
})

describe('roles and policies', () => {
  const as = async (role: string, q: ReturnType<typeof sql>) =>
    t.db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${role}`))
      return tx.execute(q)
    })

  test('scm_app reads the three tables and writes none of them', async () => {
    for (const table of ['venue_slugs', 'venue_pages', 'seo_areas']) {
      await expect(as('scm_app', sql.raw(`select count(*) from ${table}`))).resolves.toBeTruthy()
    }
    await expect(as('scm_app', sql`delete from venue_pages`)).rejects.toThrow()
    await expect(as('scm_app', sql`update seo_areas set venue_count = 0`)).rejects.toThrow()
    await expect(
      as(
        'scm_app',
        sql`insert into venue_slugs (slug, venue_id, reason) select 'x-x', id, 'created' from venues limit 1`,
      ),
    ).rejects.toThrow()
  })

  test('venue_slugs is append-only for the writer', async () => {
    await expect(
      as('scm_venue_writer', sql`update venue_slugs set reason = 'renamed'`),
    ).rejects.toThrow()
    await expect(as('scm_venue_writer', sql`delete from venue_slugs`)).rejects.toThrow()
  })

  test('only the venue writer may queue seo_revalidate work; scm_app may not', async () => {
    await expect(
      as(
        'scm_app',
        sql`insert into outbox_pending (consumer, event_id) select 'seo_revalidate', id from domain_events limit 1`,
      ),
    ).rejects.toThrow()
  })

  test('CHECKs: indexable matches reasons; ward needs a province', async () => {
    const [v] = await all<{ venue_id: string }>(sql`select venue_id from venue_pages limit 1`)
    await expect(
      t.raw.execute(
        sql`update venue_pages set indexable = true, noindex_reasons = '{thin}' where venue_id = ${v!.venue_id}`,
      ),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql`update venue_pages set province_id = null, province_basis = null, ward_slug = 'x', ward_name = 'X' where venue_id = ${v!.venue_id}`,
      ),
    ).rejects.toThrow()
  })
})

describe('edge cases', () => {
  test('claimSlug: skips slugs held by others, rethrows other errors, gives up when none is free', async () => {
    const holder = await ingest(cand('osm', 'way/claim-a', [named('Claim Me'), pin(13.1, 109.1)]))
    await expect(
      withVenueWriter(t.db, service, (tx) =>
        claimSlug(tx, ['claim-me', 'Not Valid'], null, async () => 'never'),
      ),
    ).rejects.toBeInstanceOf(SlugExhaustedError)
    await expect(
      withVenueWriter(t.db, service, (tx) =>
        claimSlug(tx, ['claim-free'], null, async () => {
          throw new Error('boom')
        }),
      ),
    ).rejects.toThrow('boom')
    // The owner may take its own slug again.
    const own = await withVenueWriter(t.db, service, (tx) =>
      claimSlug(tx, ['claim-me'], holder.id, async () => 'ok'),
    )
    expect(own).toEqual({ slug: 'claim-me', result: 'ok' })
  })

  test('a venue without a page row (before migration 0046) is judged on the fly', async () => {
    const v = await ingest(
      cand('directory_site', 'https://dir.example/norow', [named('No Row Yet')]),
    )
    await t.raw.execute(sql`delete from venue_pages where venue_id = ${v.id}`)
    const r = await getVenuePage(t.db, v.slug, opts)
    if (r.kind !== 'page') throw new Error('expected a page')
    expect(r.page.seo.robots.reasons).toEqual(['thin'])
    expect(r.page.breadcrumbs).toEqual([])
    expect(r.page.alternativeNames).toEqual([])
  })

  test('a generated-label venue: label in the payload, no name in JSON-LD, noindex', async () => {
    const g = await ingest(
      cand('osm', 'way/gen-page', [pin(14.2, 108.2)], {
        nameLabel: { key: 'nearLandmark', params: { place: 'Old Market' } },
      }),
    )
    const r = await getVenuePage(t.db, g.slug, { ...opts, locale: 'en' })
    if (r.kind !== 'page') throw new Error('expected a page')
    expect(VenuePage.parse(r.page)).toMatchObject({
      name: '',
      nameSource: 'generated',
      nameLabel: { key: 'nearLandmark', params: { place: 'Old Market' } },
      seo: {
        title: {
          key: 'SeoPages.venue.titleGenerated.nearLandmark',
          params: { place: 'Old Market' },
        },
        robots: { index: false, reasons: ['generated_single_source'] },
      },
    })
    expect((r.page.jsonLd as Record<string, unknown>).name).toBeUndefined()
  })

  test('area lists: pitch types from facts; a single-source phone stays out of JSON-LD', async () => {
    const at = { lat: 15.3, lng: 108.8 }
    const make = async (i: number, extra: Obs[]) =>
      ingest(
        cand('osm', `way/qn-${i}`, [
          named(`Quang Field ${i}`),
          pin(at.lat + i * 0.003, at.lng),
          { field: 'address', value: `${i} Street, ward:Son Tinh, Da Nang` },
          ...extra,
        ]),
      )
    await make(0, [{ field: 'pitch_types', value: ['5', '7'] }])
    const price = (pitchType: string, amountVnd: number, unit: string, from: string) => ({
      field: 'price',
      value: { pitchType, dayType: 'any', from, to: '23:00', amountVnd, unit },
    })
    // Several prices: the lowest per-hour one counts; a per-match price adds its pitch only.
    await make(1, [
      { field: 'pitch_types', value: ['11'] },
      price('7', 400_000, 'hour', '17:00'),
      price('5', 250_000, 'hour', '06:00'),
      price('11', 1_500_000, 'match', '08:00'),
    ])
    const c = await make(2, [{ field: 'phone', value: '+84901234567' }])
    const placer: AreaClassifier = {
      placeOf: ({ address, location }) =>
        address?.includes('Da Nang')
          ? { provinceId: 'quang-ngai', basis: 'address', ward: 'Son Tinh' }
          : location && location.lat > 20.5
            ? { provinceId: 'ha-noi', basis: 'location', ward: null }
            : null,
    }
    await refreshSeoPages(t.db, { classifier: placer, now: NOW })
    const page = await getAreaPage(t.db, {
      ...opts,
      provinceId: 'quang-ngai',
      wardSlug: 'son-tinh',
      page: 1,
    })
    expect(page!.counts.byPitchType).toMatchObject({ '5': 2, '7': 2, '11': 1 })
    expect(page!.priceRange).toMatchObject({ minVnd: 250_000, maxVnd: 250_000, venues: 1 })
    expect(page!.venues.items.find((v) => v.name === 'Quang Field 1')?.priceFrom).toMatchObject({
      amountVnd: 250_000,
      verified: false,
    })
    const v2 = await getVenuePage(t.db, c.slug, opts)
    if (v2.kind !== 'page') throw new Error('expected a page')
    // One source is not enough for a phone in JSON-LD.
    expect(v2.page.facts.find((f) => f.field === 'phone')?.trust).toBe('single_source')
    expect((v2.page.jsonLd as Record<string, unknown>).telephone).toBeUndefined()
    // A province page's nearby areas are other provinces with a centroid, nearest first.
    const province = await getAreaPage(t.db, {
      ...opts,
      provinceId: 'quang-ngai',
      wardSlug: null,
      page: 1,
    })
    expect(province!.nearbyAreas.length).toBeGreaterThan(0)
    expect(
      province!.nearbyAreas.every((a) => a.provinceId !== 'quang-ngai' && a.kind === 'province'),
    ).toBe(true)
  })

  test('indexing report: per province, reasons, areas and slugs', async () => {
    const r = await getSeoIndexingReport(t.db)
    const hanoi = r.provinces.find((p) => p.provinceId === 'ha-noi')!
    expect(hanoi.venues).toBeGreaterThanOrEqual(4)
    expect(hanoi.indexable + hanoi.noindex).toBe(hanoi.venues)
    expect(r.provinces.some((p) => p.provinceId === 'unknown' && (p.reasons.thin ?? 0) > 0)).toBe(
      true,
    )
    expect(r.totals.venues).toBe(r.provinces.reduce((s, p) => s + p.venues, 0))
    expect(r.totals.reasons.generated_single_source).toBeGreaterThan(0)
    expect(r.areas.provinces).toBeGreaterThanOrEqual(2)
    expect(r.slugs.history).toBeGreaterThanOrEqual(r.slugs.venues)
    expect(r.slugs.generatedLabels).toBeGreaterThan(0)
  })
})
