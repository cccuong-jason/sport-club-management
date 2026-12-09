/**
 * Unnamed venues (ADR 0040) on a real Postgres (PGlite): a candidate named only by a
 * generated label becomes a venue with `name_source = generated`, keeps an empty display
 * name, is never name evidence for the matcher, is counted apart in coverage, and yields to
 * any real name (same reference later, or a merge with a named venue).
 */
import type { GeneratedNameLabel, VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  getCoverageReport,
  refreshCoverage,
  sourceLabeler,
  type CoverageClassifier,
} from '../src/crawl-coverage'
import { VenueSearchQuery } from '@scm/contract'
import { refreshVenueSearch, searchVenues } from '../src/discovery'
import { loadMatchEntities } from '../src/venue-resolution/repository/entities'
import { mergeInTx } from '../src/venue-resolution/repository/merges'
import {
  getVenueBySlug,
  ingestCandidate,
  listVenues,
  recomputeVenueTruth,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { createTestDb, firstRow, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-10T00:00:00Z')
const service: VenueActor = { kind: 'service', id: 'unnamed-test' }
let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const label = (key: GeneratedNameLabel['key'], place: string): GeneratedNameLabel => ({
  key,
  params: { place },
})

function osm(
  ref: string,
  at: { lat: number; lng: number },
  opts: { name?: string; nameLabel?: GeneratedNameLabel; when?: Date } = {},
): VenueCandidate {
  const when = (opts.when ?? NOW).toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: ref,
    observedAt: when,
    fetchedAt: when,
    evidenceKey: null,
    extractor: 'osm-extract-v1',
    extractorConfidence: 0.85,
  }
  return {
    source: 'osm',
    sourceRef: ref,
    fetchedAt: when,
    observations: [
      { ...meta, field: 'location', value: { ...at, accuracyM: 20 } },
      ...(opts.name ? [{ ...meta, field: 'name' as const, value: opts.name }] : []),
    ],
    ...(opts.nameLabel ? { nameLabel: opts.nameLabel } : {}),
  }
}

async function venueRow(id: string) {
  const r = await t.raw.execute(sql`
    select display_name, name_key, name_source, name_label, slug, status, merged_into_id
    from venues where id = ${id}`)
  return firstRow<{
    display_name: string
    name_key: string
    name_source: string
    name_label: GeneratedNameLabel | null
    slug: string
    status: string
    merged_into_id: string | null
  }>(r)
}

describe('ingest of a label-only candidate', () => {
  test('a venue with a generated name: empty display name, label, slug from the place', async () => {
    const r = await ingestCandidate(
      t.db,
      service,
      osm('way/1', { lat: 10.71, lng: 106.71 }, { nameLabel: label('nearStreet', 'Lotus Street') }),
      { now: NOW },
    )
    expect(r.outcome).toBe('created')
    expect(r.slug).toMatch(/^pitch-lotus-street-[a-z0-9]+$/)
    const v = await venueRow(r.venueId!)
    expect(v).toMatchObject({
      display_name: '',
      name_key: '',
      name_source: 'generated',
      name_label: label('nearStreet', 'Lotus Street'),
      status: 'unverified',
    })

    const detail = await getVenueBySlug(t.db, r.slug!)
    expect(detail).toMatchObject({
      name: '',
      nameSource: 'generated',
      nameLabel: label('nearStreet', 'Lotus Street'),
    })
    const list = await listVenues(t.db, { lat: 10.71, lng: 106.71, radiusM: 500, limit: 5 })
    expect(list.items.find((i) => i.slug === r.slug)).toMatchObject({
      nameSource: 'generated',
      nameLabel: label('nearStreet', 'Lotus Street'),
    })
  })

  test('the label is not name evidence for the matcher', async () => {
    const r = await ingestCandidate(
      t.db,
      service,
      osm('way/2', { lat: 10.72, lng: 106.72 }, { nameLabel: label('inLocality', 'Ward One') }),
      { now: NOW },
    )
    const [e] = await withVenueWriter(t.db, service, (tx) => loadMatchEntities(tx, [r.venueId!]))
    expect(e!.names).toEqual([])
  })

  test('a new label for the same reference replaces the old one; nothing is observed twice', async () => {
    const at = { lat: 10.73, lng: 106.73 }
    const a = await ingestCandidate(
      t.db,
      service,
      osm('way/3', at, { nameLabel: label('inLocality', 'District Nine') }),
      { now: NOW },
    )
    const b = await ingestCandidate(
      t.db,
      service,
      osm('way/3', at, { nameLabel: label('nearLandmark', 'Old Pagoda') }),
      { now: NOW },
    )
    expect(b.venueId).toBe(a.venueId)
    expect(b.insertedObservations).toBe(0)
    expect((await venueRow(a.venueId!)).name_label).toEqual(label('nearLandmark', 'Old Pagoda'))
  })

  test('a real name for the same reference wins over the label', async () => {
    const at = { lat: 10.74, lng: 106.74 }
    const a = await ingestCandidate(
      t.db,
      service,
      osm('way/4', at, { nameLabel: label('nearStreet', 'Lotus Street') }),
      { now: NOW },
    )
    const later = new Date(NOW.getTime() + 86_400_000)
    const b = await ingestCandidate(
      t.db,
      service,
      osm('way/4', at, { name: 'Lotus Arena', when: later }),
      {
        now: later,
      },
    )
    expect(b.venueId).toBe(a.venueId)
    expect(await venueRow(a.venueId!)).toMatchObject({
      display_name: 'Lotus Arena',
      name_source: 'observed',
      name_label: null,
    })
  })

  test('merged into a named venue, the canonical venue keeps the real name', async () => {
    const unnamed = await ingestCandidate(
      t.db,
      service,
      osm('way/5', { lat: 10.75, lng: 106.75 }, { nameLabel: label('nearStreet', 'Bamboo Road') }),
      { now: NOW },
    )
    const named = await ingestCandidate(
      t.db,
      service,
      osm('node/6', { lat: 10.7502, lng: 106.75 }, { name: 'Bamboo Field' }),
      { now: NOW },
    )
    expect(named.venueId).not.toBe(unnamed.venueId)
    await withVenueWriter(t.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId: unnamed.venueId!,
        intoVenueId: named.venueId!,
        pairId: null,
        reason: 'operator',
        actor: service,
        now: NOW,
      }),
    )
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect(await venueRow(named.venueId!)).toMatchObject({
      display_name: 'Bamboo Field',
      name_source: 'observed',
      name_label: null,
    })
    // The other way round: an unnamed canonical venue takes the member's real name.
    const u2 = await ingestCandidate(
      t.db,
      service,
      osm('way/7', { lat: 10.76, lng: 106.76 }, { nameLabel: label('nearStreet', 'Pine Road') }),
      { now: NOW },
    )
    const n2 = await ingestCandidate(
      t.db,
      service,
      osm('node/8', { lat: 10.7602, lng: 106.76 }, { name: 'Pine Field' }),
      { now: NOW },
    )
    await withVenueWriter(t.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId: n2.venueId!,
        intoVenueId: u2.venueId!,
        pairId: null,
        reason: 'operator',
        actor: service,
        now: NOW,
      }),
    )
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect(await venueRow(u2.venueId!)).toMatchObject({
      display_name: 'Pine Field',
      name_source: 'observed',
    })
  })

  test('a candidate with neither a name nor a label is refused', async () => {
    const bare = osm('way/9', { lat: 10.77, lng: 106.77 })
    await expect(ingestCandidate(t.db, service, bare, { now: NOW })).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })

  test('the database refuses a generated name with a display name, or no label', async () => {
    const insert = (displayName: string, nameSource: string, nameLabel: string | null) =>
      t.raw.execute(sql`
        insert into venues (slug, display_name, name_source, name_label)
        values (${`ck-${Math.random().toString(36).slice(2, 10)}`}, ${displayName}, ${nameSource},
          ${nameLabel}::jsonb)`)
    const json = JSON.stringify(label('nearStreet', 'X Road'))
    await expect(insert('Named', 'generated', json)).rejects.toThrow()
    await expect(insert('', 'generated', null)).rejects.toThrow()
    await expect(insert('Named', 'observed', json)).rejects.toThrow()
    await expect(insert('Named', 'invented', null)).rejects.toThrow()
    await insert('', 'generated', json)
  })
})

describe('discovery search (ADR 0027) shows the label', () => {
  test('an unnamed venue is listed with its label and found by the place it names', async () => {
    await refreshVenueSearch(t.db, service, { all: true })
    const search = (q: Record<string, string | number>) =>
      searchVenues(t.db, VenueSearchQuery.parse(q), { now: NOW })
    const near = await search({ lat: 10.71, lng: 106.71, radiusM: 300 })
    expect(near.items.find((i) => i.nameLabel !== null)).toMatchObject({
      name: '',
      nameLabel: label('nearStreet', 'Lotus Street'),
    })
    const byPlace = await search({ lat: 10.71, lng: 106.71, radiusM: 5000, q: 'lotus street' })
    expect(byPlace.items.some((i) => i.nameLabel?.params.place === 'Lotus Street')).toBe(true)
  })
})

describe('coverage counts generated names apart', () => {
  test('venue_coverage carries the name source; the totals count generated names', async () => {
    const classifier: CoverageClassifier = {
      provinceOf: ({ location }) =>
        location ? { provinceId: 'ho-chi-minh', basis: 'location' } : null,
      labelOf: sourceLabeler({}),
    }
    await refreshCoverage(t.db, { classifier, now: NOW })
    const r = await t.raw.execute(sql`
      select name_source, count(*)::int as n from venue_coverage group by name_source
      order by name_source`)
    const rows = (r as unknown as { rows: { name_source: string; n: number }[] }).rows
    const generated = rows.find((x) => x.name_source === 'generated')?.n ?? 0
    expect(generated).toBeGreaterThan(0)
    const report = await getCoverageReport(t.db, { as: 'worker' })
    expect(report.totals.generatedNames).toBe(generated)
  })
})
