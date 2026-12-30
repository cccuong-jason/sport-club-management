/**
 * Source independence and probation (ADR 0048) on a real Postgres (PGlite) with the real
 * migrations, roles and RLS: the crawl source an observation came from is stored, a source on
 * probation neither corroborates nor publishes (search read model, SEO pages), sister sites
 * found by a shared site number count as one source, and the grants of the new table.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { getVenueVerdicts } from '../src/crawl-verification'
import { syncCrawlSources, type CrawlSourceDefinition } from '../src/crawler'
import { withClub } from '../src/db/client'
import { refreshVenueSearch } from '../src/discovery'
import { withOpsRole } from '../src/ops/repository/tx'
import { getVenuePage } from '../src/seo'
import {
  ingestCandidate,
  recomputeVenueTruth,
  recordVenueObservations,
  withVenueReader,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-10T05:00:00Z')
const DAY = 86_400_000
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY)
const service: VenueActor = { kind: 'service', id: 'independence-test' }
const OFFICE = '+84911222333'
const rows = <T>(r: unknown) => (r as { rows: T[] }).rows

let t: TestDb
let place = 0

function def(id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition {
  return {
    id,
    adapter: 'web_page',
    candidateSource: 'web_page',
    description: '',
    baseUrl: null,
    allowedPaths: [],
    rateLimitMs: 2000,
    robotsPolicy: 'respect',
    enabled: true,
    granularity: 'area',
    cellSizeKm: null,
    recrawlDays: 30,
    priority: 50,
    settings: {},
    ...over,
  }
}

beforeAll(async () => {
  t = await createTestDb()
  await syncCrawlSources(t.db, [
    def('web_page'),
    def('commoncrawl', { adapter: 'commoncrawl', trust: 'probation' }),
    def('overture', { adapter: 'overture', candidateSource: 'overture', trust: 'probation' }),
    def('thegioithethao', {
      adapter: 'directory',
      candidateSource: 'directory_site',
      baseUrl: 'https://thegioithethao.vn',
    }),
  ])
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const meta = (
  source: 'web_page' | 'directory_site' | 'overture',
  sourceRef: string,
  origin: string | null,
) => ({
  source,
  sourceRef,
  observedAt: daysAgo(3).toISOString(),
  fetchedAt: daysAgo(3).toISOString(),
  evidenceKey: `snap-${sourceRef}`,
  extractor: 'test',
  extractorConfidence: 0.8,
  origin,
})

/** A venue a web page states (name, pin, phone), from the given crawl source. */
async function pageVenue(name: string, origin: string | null, host = `p${++place}.vn`) {
  const ref = `https://${host}/san-${place}`
  const at = { lat: 21 + place * 0.03, lng: 105.8, accuracyM: 20 }
  const r = await ingestCandidate(
    t.db,
    service,
    {
      source: 'web_page',
      sourceRef: ref,
      fetchedAt: daysAgo(3).toISOString(),
      observations: [
        { ...meta('web_page', ref, origin), field: 'name', value: name },
        { ...meta('web_page', ref, origin), field: 'location', value: at },
        { ...meta('web_page', ref, origin), field: 'phone', value: `+8490${1000000 + place}` },
      ],
    },
    { now: daysAgo(3) },
  )
  return r.venueId!
}

const venueRow = async (id: string) =>
  rows<{ publishable: boolean; slug: string; status: string }>(
    await t.db.execute(sql`select publishable, slug, status from venues where id = ${id}::uuid`),
  )[0]!

const searchRow = async (id: string) =>
  rows(await t.db.execute(sql`select venue_id from venue_search where venue_id = ${id}::uuid`))
    .length

describe('the crawl source of an observation', () => {
  test('is stored with it; malformed ids are rejected at the contract', async () => {
    const id = await pageVenue('San Origin', 'web_page')
    const origins = rows(
      await t.db.execute(
        sql`select distinct origin from observations where venue_id = ${id}::uuid`,
      ),
    )
    expect(origins).toEqual([{ origin: 'web_page' }])
    await expect(
      ingestCandidate(t.db, service, {
        source: 'web_page',
        sourceRef: 'https://x.example.vn/a',
        fetchedAt: NOW.toISOString(),
        observations: [
          {
            ...meta('web_page', 'https://x.example.vn/a', 'Not An Id!'),
            field: 'name',
            value: 'X',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

describe('a source on probation', () => {
  test('a venue only it knows is kept but not published, and has no verdicts', async () => {
    const id = await pageVenue('San Probation', 'commoncrawl')
    expect((await venueRow(id)).publishable).toBe(false)
    expect((await getVenueVerdicts(t.db, id)).verdicts).toEqual([])
    await refreshVenueSearch(t.db, service, { venueIds: [id] })
    expect(await searchRow(id)).toBe(0)
    const { slug } = await venueRow(id)
    const page = await getVenuePage(t.db, slug, {
      locale: 'vi',
      siteUrl: 'https://example.test',
      now: NOW,
    })
    expect(page.kind).toBe('not_found')
    const [published] = rows<{ n: number }>(
      await t.db.execute(sql`select count(*)::int as n from venues where publishable`),
    )
    expect(published!.n).toBeGreaterThan(0)

    // A trusted source states it too: published, judged on the trusted statements only.
    const ref = `https://thegioithethao.vn/san-probation`
    await recordVenueObservations(
      t.db,
      service,
      id,
      [
        { ...meta('directory_site', ref, 'thegioithethao'), field: 'name', value: 'San Probation' },
        {
          ...meta('directory_site', ref, 'thegioithethao'),
          field: 'location',
          value: { lat: 21.5, lng: 105.8, accuracyM: 30 },
        },
      ],
      { now: daysAgo(2) },
    )
    expect((await venueRow(id)).publishable).toBe(true)
    const view = await getVenueVerdicts(t.db, id)
    const name = view.verdicts.find((v) => v.field === 'name')!
    expect(name).toMatchObject({ verdict: 'single_source', families: 1 })
    expect(name.evidence.map((e) => e.source)).toEqual(['directory_site'])
    expect(view.verdicts.find((v) => v.field === 'phone')).toBeUndefined()
    await refreshVenueSearch(t.db, service, { venueIds: [id] })
    expect(await searchRow(id)).toBe(1)
  })

  test('the daily recompute applies a trust change made in the registry', async () => {
    const id = await pageVenue('San Later Probation', 'web_page')
    expect((await venueRow(id)).publishable).toBe(true)
    await t.db.execute(sql`update crawl_sources set trust = 'probation' where id = 'web_page'`)
    try {
      await recomputeVenueTruth(t.db, service, { now: NOW })
      expect((await venueRow(id)).publishable).toBe(false)
    } finally {
      await t.db.execute(sql`update crawl_sources set trust = 'trusted' where id = 'web_page'`)
    }
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect((await venueRow(id)).publishable).toBe(true)
  })
})

describe('Overture on a venue page (ADR 0073)', () => {
  test('on probation nothing of it is on the page; once trusted it fills and is credited', async () => {
    const id = await pageVenue('San Lotus', 'web_page')
    const ref = '00000000-0000-4000-8000-000000000077'
    const phone = `+8490${1000000 + place}`
    const at = { lat: 21 + place * 0.03, lng: 105.8, accuracyM: 20 }
    // As the crawler writes it: matched on name, pin and phone, then linked by its own id.
    const ingest = async (observations: { field: string; value: unknown }[]) => {
      const r = await ingestCandidate(
        t.db,
        service,
        {
          source: 'overture',
          sourceRef: ref,
          fetchedAt: daysAgo(3).toISOString(),
          observations: observations.map((o) => ({ ...meta('overture', ref, 'overture'), ...o })),
        },
        { now: daysAgo(2) },
      )
      expect(r.venueId).toBe(id)
    }
    await ingest([
      { field: 'name', value: 'San Lotus' },
      { field: 'location', value: at },
      { field: 'phone', value: phone },
    ])
    await ingest([
      { field: 'name', value: 'Lotus Courts By The Lake' },
      { field: 'address', value: '77 Lakeside Road' },
    ])
    const read = async () => {
      const { slug } = await venueRow(id)
      const p = await getVenuePage(t.db, slug, {
        locale: 'vi',
        siteUrl: 'https://example.test',
        now: NOW,
      })
      if (p.kind !== 'page') throw new Error('no page')
      return JSON.stringify(p.page)
    }
    const before = await read()
    expect(before).toContain('San Lotus')
    expect(before).not.toMatch(/overture|Overture|Lakeside|By The Lake/)

    await t.db.execute(sql`update crawl_sources set trust = 'trusted' where id = 'overture'`)
    try {
      await recomputeVenueTruth(t.db, service, { now: NOW })
      const after = await read()
      expect(after).toContain('77 Lakeside Road')
      expect(after).toContain('Overture Maps Foundation')
    } finally {
      await t.db.execute(sql`update crawl_sources set trust = 'probation' where id = 'overture'`)
      await recomputeVenueTruth(t.db, service, { now: NOW })
    }
  })

  test('the public role reads which kinds are on probation, and nothing else of a source', async () => {
    const seen = await withVenueReader(t.db, (tx) =>
      tx.execute(sql`select candidate_source, trust from crawl_sources where trust = 'probation'`),
    )
    expect(rows(seen).length).toBeGreaterThan(0)
    for (const column of ['settings', 'enabled', 'base_url']) {
      const err = await withVenueReader(t.db, (tx) =>
        tx.execute(sql`select ${sql.raw(column)} from crawl_sources`),
      ).then(
        () => null,
        (e: unknown) => e as Error & { cause?: Error },
      )
      expect(String(err?.cause?.message ?? err?.message)).toMatch(/permission denied/)
    }
  })
})

describe('sister sites (one organisation)', () => {
  test('a number most of two sites venues share links them; then they count as one', async () => {
    // Three venues both alpha-sister.vn and beta-sister.vn list with the office number, each
    // with its name on both (different pages, so not a mirror). Subdomains of one domain are
    // one organisation already; these are two domains.
    const ids: string[] = []
    for (const name of ['San Sister One', 'San Sister Two', 'San Sister Three']) {
      const id = await pageVenue(name, 'web_page')
      ids.push(id)
      const obs = (host: string) => [
        {
          ...meta('web_page', `https://${host}/${host[0]}-${id}`, 'web_page'),
          field: 'phone' as const,
          value: OFFICE,
        },
        {
          ...meta('web_page', `https://${host}/${host[0]}-${id}`, 'web_page'),
          field: 'name' as const,
          value: name,
        },
      ]
      await recordVenueObservations(
        t.db,
        service,
        id,
        [...obs('alpha-sister.vn'), ...obs('beta-sister.vn')],
        {
          now: daysAgo(2),
        },
      )
    }
    // Before the links exist the two sites corroborate each other.
    const before = await getVenueVerdicts(t.db, ids[0]!)
    expect(before.verdicts.find((v) => v.field === 'name')).toMatchObject({
      verdict: 'corroborated',
    })

    const r = await recomputeVenueTruth(t.db, service, { now: NOW })
    expect(r.siteLinks).toBeGreaterThanOrEqual(1)
    const links = rows<{ site_a: string; site_b: string; reason: string; phone_hash: string }>(
      await withOpsRole(t.db, 'scm_ops_reader', (tx) =>
        tx.execute(sql`select site_a, site_b, reason, phone_hash from source_site_links`),
      ),
    )
    expect(links).toContainEqual(
      expect.objectContaining({
        site_a: 'alpha-sister.vn',
        site_b: 'beta-sister.vn',
        reason: 'site_phone',
      }),
    )
    // The number itself is not stored.
    expect(JSON.stringify(links)).not.toContain('911222333')

    const after = await getVenueVerdicts(t.db, ids[0]!)
    const name = after.verdicts.find((v) => v.field === 'name')!
    // The page venue's own host and the two sisters: two independent sources, not three.
    expect(name.families).toBe(2)
    const phone = after.verdicts.find((v) => v.field === 'phone' && v.value === OFFICE)
    expect(phone?.families ?? 1).toBe(1)
  })
})

describe('grants and RLS', () => {
  test('scm_app cannot read the links; the ops reader and the venue writer can', async () => {
    const admin = await seedUser(t, 'Independence Admin')
    const club = await seedClub(t, 'Independence Club', admin)
    const err = await withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
      tx.execute(sql`select count(*) from source_site_links`),
    ).then(
      () => null,
      (e: unknown) => e as Error & { cause?: Error },
    )
    expect(String(err?.cause?.message ?? err?.message)).toMatch(/permission denied/)
    await expect(
      withOpsRole(t.db, 'scm_ops_reader', (tx) => tx.execute(sql`delete from source_site_links`)),
    ).rejects.toThrow()
    const n = await withVenueWriter(t.db, service, (tx) =>
      tx.execute(sql`select count(*)::int as n from source_site_links`),
    )
    expect(rows<{ n: number }>(n)[0]!.n).toBeGreaterThanOrEqual(1)
    const trust = await withVenueWriter(t.db, service, (tx) =>
      tx.execute(sql`select id, trust from crawl_sources where id = 'commoncrawl'`),
    )
    expect(rows(trust)).toEqual([{ id: 'commoncrawl', trust: 'probation' }])
    const rls = await t.db.execute(
      sql`select relrowsecurity, relforcerowsecurity from pg_class where relname = 'source_site_links'`,
    )
    expect(rows(rls)).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
  })
})
