/**
 * Crawl data at scale, measured (ADR 0034). Loads a synthetic crawl (100k rows by default) of
 * snapshots, observations, job keys and venue sources, times the writes and the retention
 * queries, and prints table and index sizes and the plans of the hot lookups.
 *
 *   pnpm --filter @scm/core bench:crawl                          PGlite in memory
 *   BENCH_DATABASE_URL=postgres://.../scratch pnpm ... bench:crawl   a real, empty database
 *   BENCH_ROWS=20000                                             a smaller load
 *
 * It never reads DATABASE_URL: the target must be a scratch database (it is filled and left
 * full). Prints JSON; no secrets.
 */
import { sql } from 'drizzle-orm'
import type { Database } from '../src/db/client'
import { runMigrations, migratePglite } from '../src/db/migrate'
import { openPglite } from '../src/db/pglite'
import { connectPostgres } from '../src/db/postgres'
import { observations, venues, venueSources } from '../src/db/venue-schema'
import { crawlJobKeys } from '../src/db/crawler-schema'
import { saveCrawlSnapshot, saveCrawlSnapshots, type SnapshotMeta } from '../src/crawler'
import { expireCrawlJobKeys, expireSnapshots } from '../src/crawl-retention'
import { DEFAULT_CRAWL_RETENTION } from '../src/crawl-retention/domain'
import { rowsOf } from '../src/venue-truth/repository/tx'

const ROWS = Number(process.env.BENCH_ROWS || 100_000)
const VENUES = Math.max(100, Math.round(ROWS / 50))
const BATCH = 1000
const url = process.env.BENCH_DATABASE_URL || 'pglite://memory'

const hex = (n: number, len = 64) => n.toString(16).padStart(len, '0')
const ms = (t0: number) => Math.round(performance.now() - t0)
const uuid = (n: number) => `00000000-0000-4000-8000-${hex(n, 12)}`

async function open(): Promise<{ db: Database; engine: string; close: () => Promise<void> }> {
  if (url.startsWith('pglite:')) {
    const { db, client } = await openPglite(url)
    await migratePglite(db)
    return {
      db,
      engine: `pglite ${(await client.query<{ v: string }>("select current_setting('server_version') as v")).rows[0]!.v}`,
      close: () => client.close(),
    }
  }
  await runMigrations(url)
  const { db, end } = connectPostgres(url, { max: 4 })
  const v = rowsOf<{ v: string }>(
    await db.execute(sql`select current_setting('server_version') as v`),
  )[0]!.v
  return { db, engine: `postgres ${v}`, close: end }
}

function snapshot(i: number, ref: number, related: string[] = []): SnapshotMeta {
  return {
    key: `crawl/web-page/${hex(i)}.html`,
    runId: null,
    source: 'web_page',
    sourceRef: `https://pitch-${ref}.example.test/`,
    url: `https://pitch-${ref}.example.test/`,
    kind: 'html',
    contentType: 'text/html',
    byteSize: 20_000,
    sha256: hex(i * 7919),
    httpStatus: 200,
    fetchedAt: '2027-01-01T00:00:00.000Z',
    publishedAt: null,
    related,
  }
}

async function main() {
  const { db, engine, close } = await open()
  const existing = rowsOf<{ n: number }>(
    await db.execute(sql`select count(*)::int as n from crawl_snapshots`),
  )[0]!.n
  if (existing > 0) throw new Error('bench_target_not_empty: use a scratch database')
  const out: Record<string, unknown> = { engine, rows: ROWS, venues: VENUES }
  const timings: Record<string, number> = {}

  // Venues and their sources (the candidates' matching keys).
  let t0 = performance.now()
  for (let i = 0; i < VENUES; i += BATCH) {
    const n = Math.min(BATCH, VENUES - i)
    await db.insert(venues).values(
      Array.from({ length: n }, (_, k) => ({
        id: uuid(i + k + 1),
        slug: `bench-${i + k}`,
        displayName: `Bench pitch ${i + k}`,
      })),
    )
    await db.insert(venueSources).values(
      Array.from({ length: n }, (_, k) => ({
        venueId: uuid(i + k + 1),
        source: 'web_page' as const,
        sourceRef: `https://pitch-${i + k}.example.test/`,
        sourceFamily: `web:pitch-${i + k}.example.test`,
        lastFetchedAt: new Date('2027-01-01T00:00:00Z'),
      })),
    )
  }
  timings.venuesAndSources = ms(t0)

  // Snapshots: one row per statement (the old path) on a sample, then batches.
  const sample = Math.min(2000, ROWS)
  t0 = performance.now()
  for (let i = 0; i < sample; i++) await saveCrawlSnapshot(db, snapshot(i, i % VENUES))
  const perRow = performance.now() - t0
  timings.snapshotsPerRowSample = Math.round(perRow)
  out.snapshotsPerRowRowsPerSec = Math.round(sample / (perRow / 1000))
  t0 = performance.now()
  for (let i = sample; i < ROWS; i += 500) {
    const list = Array.from({ length: Math.min(500, ROWS - i) }, (_, k) => {
      const n = i + k
      // Every tenth snapshot is a page listing the image snapshot before it.
      return n % 10 === 0
        ? snapshot(n, n % VENUES, [`crawl/web-page/${hex(n - 1)}.html`])
        : snapshot(n, n % VENUES)
    })
    await saveCrawlSnapshots(db, list)
  }
  const batched = performance.now() - t0
  timings.snapshotsBatched = Math.round(batched)
  out.snapshotsBatchedRowsPerSec = Math.round((ROWS - sample) / (batched / 1000))
  t0 = performance.now()
  const resave = Array.from({ length: Math.min(10_000, ROWS) }, (_, n) => snapshot(n, n % VENUES))
  for (let i = 0; i < resave.length; i += 500)
    await saveCrawlSnapshots(db, resave.slice(i, i + 500))
  timings.snapshotsRecrawlUpsert10k = ms(t0)

  // Observations: what the ingest path writes (batches per candidate; here per 1000).
  t0 = performance.now()
  const fields = ['name', 'phone', 'price', 'opening_hours', 'surface'] as const
  for (let i = 0; i < ROWS; i += BATCH) {
    await db.insert(observations).values(
      Array.from({ length: Math.min(BATCH, ROWS - i) }, (_, k) => {
        const n = i + k
        const field = fields[n % fields.length]!
        return {
          venueId: uuid((n % VENUES) + 1),
          field,
          factKey: field === 'price' ? `slot-${n % 4}` : '',
          value: { v: n % 13 },
          valueHash: hex(n % 13, 16),
          source: 'web_page' as const,
          sourceRef: `https://pitch-${n % VENUES}.example.test/`,
          sourceFamily: `web:pitch-${n % VENUES}.example.test`,
          observedAt: new Date(Date.UTC(2026, 0, 1) + n * 60_000),
          fetchedAt: new Date(Date.UTC(2026, 0, 1) + n * 60_000),
          evidenceKey: `crawl/web-page/${hex(n)}.html`,
          extractor: 'rules',
          extractorConfidence: 0.8,
        }
      }),
    )
  }
  const obs = performance.now() - t0
  timings.observationsBatched = Math.round(obs)
  out.observationsRowsPerSec = Math.round(ROWS / (obs / 1000))

  // Job keys (the frontier's dedupe keys), batched.
  t0 = performance.now()
  for (let i = 0; i < ROWS; i += BATCH) {
    await db.insert(crawlJobKeys).values(
      Array.from({ length: Math.min(BATCH, ROWS - i) }, (_, k) => ({
        key: `fetch:${hex(i + k, 24)}`,
        queue: 'crawl-fetch',
        outcome: 'fetched',
        completedAt: new Date(Date.UTC(2026, 0, 1) + (i + k) * 60_000),
      })),
    )
  }
  timings.jobKeysBatched = ms(t0)
  await db.execute(sql`analyze crawl_snapshots`)
  await db.execute(sql`analyze observations`)
  await db.execute(sql`analyze crawl_job_keys`)

  // Hot lookups.
  const time = async (name: string, n: number, q: (i: number) => Promise<unknown>) => {
    const t = performance.now()
    for (let i = 0; i < n; i++) await q(i)
    timings[name] = Math.round(((performance.now() - t) / n) * 1000) / 1000
  }
  await time('venueObservationsReadMs', 200, (i) =>
    db.execute(sql`select * from observations where venue_id = ${uuid((i % VENUES) + 1)}::uuid`),
  )
  await time('shaReferencedMs', 1000, (i) =>
    db.execute(sql`select exists (select 1 from crawl_snapshots where sha256 = ${hex(i * 7919)})`),
  )
  await time('relatedListedMs', 200, (i) =>
    db.execute(
      sql`select 1 from crawl_snapshots where related <> '[]'::jsonb and related @> jsonb_build_array(${`crawl/web-page/${hex(i * 10 + 9)}.html`}::text) limit 1`,
    ),
  )
  await time('venueSourceMatchMs', 1000, (i) =>
    db.execute(
      sql`select venue_id from venue_sources where source = 'web_page' and source_ref = ${`https://pitch-${i % VENUES}.example.test/`}`,
    ),
  )

  const plan = async (q: ReturnType<typeof sql>) => {
    const r = rowsOf<Record<string, unknown>>(await db.execute(sql`explain (format json) ${q}`))
    const raw = Object.values(r[0]!)[0]
    const json = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { Plan: unknown }[]
    const names: string[] = []
    const walk = (p: { 'Node Type'?: string; 'Index Name'?: string; Plans?: unknown[] }) => {
      names.push([p['Node Type'], p['Index Name']].filter(Boolean).join(' '))
      for (const c of p.Plans ?? []) walk(c as typeof p)
    }
    walk(json[0]!.Plan as Parameters<typeof walk>[0])
    return names.join(' > ')
  }
  out.plans = {
    shaReferenced: await plan(sql`select 1 from crawl_snapshots where sha256 = ${hex(7919)}`),
    relatedListed: await plan(
      sql`select 1 from crawl_snapshots where related <> '[]'::jsonb and related @> '["crawl/web-page/x.html"]'::jsonb`,
    ),
    jobKeysExpired: await plan(
      sql`select key from crawl_job_keys where completed_at < '2026-01-10'::timestamptz limit 1000`,
    ),
    venueObservations: await plan(
      sql`select * from observations where venue_id = ${uuid(1)}::uuid and field = 'price'`,
    ),
  }

  // Retention over the load: half the snapshots are old; keys older than 30 days of `now`.
  await db.execute(
    sql`update crawl_snapshots set last_seen_at = '2026-01-01T00:00:00Z' where key < ${`crawl/web-page/${hex(Math.floor(ROWS / 2))}.html`}`,
  )
  const now = new Date(Date.UTC(2026, 0, 1) + ROWS * 30_000 + 30 * 86_400_000)
  t0 = performance.now()
  const expired = await expireSnapshots(db, { now: new Date('2026-12-01T00:00:00Z') })
  timings.expireSnapshots = ms(t0)
  t0 = performance.now()
  const keys = await expireCrawlJobKeys(db, { now, config: DEFAULT_CRAWL_RETENTION })
  timings.expireJobKeys = ms(t0)
  out.retention = {
    snapshotsDeleted: expired.deleted,
    blobsMarked: expired.marked,
    jobKeysDeleted: keys,
  }

  const sizes = rowsOf<{ name: string; kind: string; bytes: number }>(
    await db.execute(sql`
      select c.relname as name, case c.relkind when 'i' then 'index' else 'table' end as kind,
             pg_relation_size(c.oid)::bigint as bytes
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'i')
        and (c.relname like 'crawl_snapshots%' or c.relname like 'crawl_job_keys%'
             or c.relname like 'observations%' or c.relname like 'venue_sources%'
             or c.relname like 'crawl_blob_gc%')
      order by c.relname`),
  )
  out.sizesKiB = Object.fromEntries(sizes.map((s) => [s.name, Math.round(Number(s.bytes) / 1024)]))
  out.timingsMs = timings
  console.log(JSON.stringify(out, null, 2))
  await close()
}

await main()
