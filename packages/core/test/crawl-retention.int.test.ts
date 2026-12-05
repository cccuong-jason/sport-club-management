import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { blobSha256 } from '../src/blobs/domain'
import { pgContentStore } from '../src/blobs/postgres'
import { memoryContentStore, type ContentStore } from '../src/blobs/store'
import {
  getCrawlSnapshot,
  markCrawlJobDone,
  saveCrawlSnapshots,
  type SnapshotMeta,
} from '../src/crawler'
import {
  collectBlobs,
  expireCrawlJobKeys,
  expireSnapshots,
  runCrawlRetention,
} from '../src/crawl-retention'
import { DEFAULT_CRAWL_RETENTION, type CrawlRetentionConfig } from '../src/crawl-retention/domain'
import { createTestDb, type TestDb } from './helpers/db'

/*
 * Crawl retention against real Postgres (ADR 0034): snapshot expiry, blob marks and the grace
 * protocol, job keys, and the grants (scm_crawler only; observations stay append-only).
 */

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})
beforeEach(async () => {
  await t.client.exec(
    'delete from crawl_snapshots; delete from crawl_blob_gc; delete from blob_objects; delete from crawl_job_keys;',
  )
})

const NOW = new Date('2027-06-01T00:00:00.000Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY)
const cfg = (over: Partial<CrawlRetentionConfig> = {}): CrawlRetentionConfig => ({
  ...DEFAULT_CRAWL_RETENTION,
  ...over,
})
const sha = (s: string) => blobSha256(new TextEncoder().encode(s))

function snap(key: string, over: Partial<SnapshotMeta> = {}): SnapshotMeta {
  return {
    key,
    runId: null,
    source: 'web_page',
    sourceRef: 'https://pitch.example.test/',
    url: 'https://pitch.example.test/',
    kind: 'html',
    contentType: 'text/html',
    byteSize: 10,
    sha256: sha(key),
    httpStatus: 200,
    fetchedAt: '2027-01-01T00:00:00.000Z',
    publishedAt: null,
    related: [],
    ...over,
  }
}

async function seen(key: string, at: Date) {
  await t.client.query('update crawl_snapshots set last_seen_at = $1 where key = $2', [
    at.toISOString(),
    key,
  ])
}

async function keys(): Promise<string[]> {
  const r = await t.client.query<{ key: string }>('select key from crawl_snapshots order by key')
  return r.rows.map((x) => x.key)
}

async function marks(): Promise<string[]> {
  const r = await t.client.query<{ sha256: string }>('select sha256 from crawl_blob_gc order by 1')
  return r.rows.map((x) => x.sha256)
}

async function markAt(s: string, at: Date) {
  await t.client.query(
    'insert into crawl_blob_gc (sha256, marked_at) values ($1, $2) on conflict (sha256) do update set marked_at = excluded.marked_at',
    [s, at.toISOString()],
  )
}

describe('saveCrawlSnapshots', () => {
  test('one statement for many rows; a repeated key keeps its first occurrence', async () => {
    const list = Array.from({ length: 250 }, (_, i) => snap(`crawl/web-page/${i}.html`))
    await saveCrawlSnapshots(t.db, [...list, { ...list[0]!, url: 'https://other.example.test/' }])
    expect(await keys()).toHaveLength(250)
    expect((await getCrawlSnapshot(t.db, list[0]!.key))?.url).toBe('https://pitch.example.test/')
    await saveCrawlSnapshots(t.db, [])
  })

  test('saving again moves last_seen_at and the run, never the first fetch', async () => {
    const s = snap('crawl/web-page/a.html')
    await saveCrawlSnapshots(t.db, [s])
    await seen(s.key, ago(400))
    await saveCrawlSnapshots(t.db, [{ ...s, fetchedAt: '2027-05-01T00:00:00.000Z' }])
    const r = await t.client.query<{ last_seen_at: Date | string; fetched_at: Date | string }>(
      'select last_seen_at, fetched_at from crawl_snapshots where key = $1',
      [s.key],
    )
    expect(new Date(r.rows[0]!.last_seen_at).getTime()).toBeGreaterThan(
      ago(1).getTime() - 400 * DAY,
    )
    expect(new Date(r.rows[0]!.last_seen_at).getTime()).toBeGreaterThan(Date.now() - 60_000)
    expect(new Date(r.rows[0]!.fetched_at).toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  test('a snapshot naming a marked blob removes the mark in the same write', async () => {
    const s = snap('crawl/web-page/b.html')
    await markAt(s.sha256, ago(10))
    await markAt(sha('unrelated'), ago(10))
    await saveCrawlSnapshots(t.db, [s])
    expect(await marks()).toEqual([sha('unrelated')])
  })
})

describe('expireSnapshots', () => {
  test('old snapshots go unless latest of their reference or listed as related by a kept page', async () => {
    const ref = 'https://pitch.example.test/'
    const img = snap('crawl/web-page/img-old.jpg', {
      sourceRef: 'https://pitch.example.test/a.jpg',
      kind: 'image',
      contentType: 'image/jpeg',
    })
    const imgNew = snap('crawl/web-page/img-new.jpg', {
      sourceRef: img.sourceRef,
      kind: 'image',
      contentType: 'image/jpeg',
    })
    const v1 = snap('crawl/web-page/v1.html', { sourceRef: ref })
    const v2 = snap('crawl/web-page/v2.html', { sourceRef: ref, related: [img.key] })
    const v3 = snap('crawl/web-page/v3.html', { sourceRef: ref })
    const lonely = snap('crawl/web-page/lonely.html', { sourceRef: 'https://lonely.example.test/' })
    // v1 shares its bytes with a kept snapshot under another reference: no mark for them.
    const twin = snap('crawl/web-page/twin.html', {
      sourceRef: 'https://mirror.example.test/',
      sha256: v1.sha256,
    })
    await saveCrawlSnapshots(t.db, [img, imgNew, v1, v2, v3, lonely, twin])
    await seen(img.key, ago(300))
    await seen(imgNew.key, ago(1))
    await seen(v1.key, ago(300))
    await seen(v2.key, ago(250))
    await seen(v3.key, ago(1))
    await seen(lonely.key, ago(999))
    await seen(twin.key, ago(5))

    const r = await expireSnapshots(t.db, { now: NOW, config: cfg({ snapshotDays: 180 }) })
    // v1 and v2 are older versions of their page; img is older, but v2 listed it... and v2 is
    // gone in the same statement, so img stays until the next run sees no page listing it.
    expect(r.deleted).toBe(2)
    expect(await keys()).toEqual([img.key, imgNew.key, lonely.key, twin.key, v3.key].sort())
    expect(await marks()).toEqual([v2.sha256])
    const again = await expireSnapshots(t.db, { now: NOW, config: cfg({ snapshotDays: 180 }) })
    expect(again).toEqual({ deleted: 1, marked: 1 })
    expect(await keys()).toEqual([imgNew.key, lonely.key, twin.key, v3.key].sort())
    expect(await marks()).toEqual([img.sha256, v2.sha256].sort())
  })

  test('the cutoff is exclusive and 0 days switches expiry off', async () => {
    const a = snap('crawl/osm/a.json', { source: 'osm', sourceRef: 'overpass:x' })
    const b = snap('crawl/osm/b.json', { source: 'osm', sourceRef: 'overpass:x' })
    await saveCrawlSnapshots(t.db, [a, b])
    await seen(a.key, ago(180))
    await seen(b.key, ago(1))
    expect(await expireSnapshots(t.db, { now: NOW, config: cfg({ snapshotDays: 180 }) })).toEqual({
      deleted: 0,
      marked: 0,
    })
    await seen(a.key, new Date(ago(180).getTime() - 1))
    expect(await expireSnapshots(t.db, { now: NOW, config: cfg({ snapshotDays: 0 }) })).toEqual({
      deleted: 0,
      marked: 0,
    })
    expect(await expireSnapshots(t.db, { now: NOW, config: cfg({ snapshotDays: 180 }) })).toEqual({
      deleted: 1,
      marked: 1,
    })
  })

  test('works through more rows than one batch', async () => {
    const list = Array.from({ length: 7 }, (_, i) =>
      snap(`crawl/osm/${i}.json`, { source: 'osm', sourceRef: 'overpass:y' }),
    )
    await saveCrawlSnapshots(t.db, list)
    for (const [i, s] of list.entries()) await seen(s.key, ago(400 - i))
    const r = await expireSnapshots(t.db, { now: NOW, config: cfg({ batchSize: 2 }) })
    expect(r).toEqual({ deleted: 6, marked: 6 })
    expect(await keys()).toEqual([list[6]!.key])
  })
})

describe('collectBlobs', () => {
  async function stored(store: ContentStore, text: string) {
    return (await store.put(new TextEncoder().encode(text))).sha256
  }

  test('deletes bytes of marks past the grace period; younger marks wait', async () => {
    const blobs = pgContentStore(t.db)
    const old = await stored(blobs, 'old page')
    const young = await stored(blobs, 'young page')
    await markAt(old, new Date(NOW.getTime() - 25 * 3_600_000))
    await markAt(young, new Date(NOW.getTime() - 23 * 3_600_000))
    expect(await collectBlobs(t.db, blobs, { now: NOW, config: cfg() })).toEqual({
      deleted: 1,
      cleared: 0,
    })
    expect(await blobs.has(old)).toBe(false)
    expect(await blobs.has(young)).toBe(true)
    expect(await marks()).toEqual([young])
  })

  test('a mark whose blob is referenced again is cleared and the bytes stay', async () => {
    const blobs = pgContentStore(t.db)
    const s = snap('crawl/web-page/back.html')
    const real = await stored(blobs, 'came back')
    await markAt(real, ago(3))
    // A row naming it exists without the mark having been removed (written by an old worker).
    await t.client.query(
      `insert into crawl_snapshots (key, source, source_ref, kind, content_type, byte_size, sha256, fetched_at)
       values ($1, 'web_page', $2, 'html', 'text/html', 1, $3, now())`,
      [s.key, s.sourceRef, real],
    )
    expect(await collectBlobs(t.db, blobs, { now: NOW })).toEqual({ deleted: 0, cleared: 1 })
    expect(await blobs.has(real)).toBe(true)
    expect(await marks()).toEqual([])
  })

  test('many marks across transactions; a missing blob is fine', async () => {
    const blobs = memoryContentStore()
    const all: string[] = []
    for (let i = 0; i < 12; i++) all.push(await stored(blobs, `doc ${i}`))
    for (const s of all) await markAt(s, ago(2))
    await markAt(sha('never stored'), ago(2))
    expect(await collectBlobs(t.db, blobs, { now: NOW, marksPerTx: 5 })).toEqual({
      deleted: 13,
      cleared: 0,
    })
    expect(blobs.size()).toBe(0)
  })

  test('two collectors at once delete each blob once', async () => {
    const deletes: string[] = []
    const inner = memoryContentStore()
    const counting: ContentStore = {
      ...inner,
      kind: 'memory',
      put: (b) => inner.put(b),
      get: (s) => inner.get(s),
      has: (s) => inner.has(s),
      async delete(s) {
        deletes.push(s)
        await inner.delete(s)
      },
    }
    for (let i = 0; i < 20; i++) await markAt(await stored(inner, `race ${i}`), ago(2))
    const [a, b] = await Promise.all([
      collectBlobs(t.db, counting, { now: NOW, marksPerTx: 3 }),
      collectBlobs(t.db, counting, { now: NOW, marksPerTx: 3 }),
    ])
    expect(a.deleted + b.deleted).toBe(20)
    expect(new Set(deletes).size).toBe(20)
    expect(deletes).toHaveLength(20)
  })

  test('a snapshot saved during a collection never loses its bytes', async () => {
    const inner = memoryContentStore()
    const text = new TextEncoder().encode('contended page')
    const s = snap('crawl/web-page/contended.html', { sha256: blobSha256(text) })
    await inner.put(text)
    await markAt(s.sha256, ago(2))
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let entered!: () => void
    const inDelete = new Promise<void>((r) => (entered = r))
    const slow: ContentStore = {
      ...inner,
      kind: 'memory',
      put: (b) => inner.put(b),
      get: (x) => inner.get(x),
      has: (x) => inner.has(x),
      async delete(x) {
        entered()
        await gate
        await inner.delete(x)
      },
    }
    const collecting = collectBlobs(t.db, slow, { now: NOW })
    await inDelete
    // The writer's protocol: rows first (waits on the collector's lock), then bytes.
    const writing = saveCrawlSnapshots(t.db, [s]).then(() => inner.put(text))
    release()
    await Promise.all([collecting, writing])
    expect(await inner.get(s.sha256)).toEqual(text)
    expect(await getCrawlSnapshot(t.db, s.key)).not.toBeNull()
    expect(await marks()).toEqual([])
  })
})

describe('expireCrawlJobKeys and the whole job', () => {
  async function jobKey(key: string, at: Date) {
    await markCrawlJobDone(t.db, { key, queue: 'crawl-emit', runId: null, outcome: 'created' })
    await t.client.query('update crawl_job_keys set completed_at = $1 where key = $2', [
      at.toISOString(),
      key,
    ])
  }

  test('old keys go in batches; recent keys and 0 days stay', async () => {
    for (let i = 0; i < 5; i++) await jobKey(`emit:old-${i}`, ago(31 + i))
    await jobKey('emit:recent', ago(29))
    expect(await expireCrawlJobKeys(t.db, { now: NOW, config: cfg({ jobKeyDays: 0 }) })).toBe(0)
    expect(await expireCrawlJobKeys(t.db, { now: NOW, config: cfg({ batchSize: 2 }) })).toBe(5)
    const r = await t.client.query<{ key: string }>('select key from crawl_job_keys')
    expect(r.rows.map((x) => x.key)).toEqual(['emit:recent'])
  })

  test('runCrawlRetention runs every step; without a store the marks stay', async () => {
    const blobs = pgContentStore(t.db)
    const a = snap('crawl/osm/r1.json', { source: 'osm', sourceRef: 'overpass:z' })
    const b = snap('crawl/osm/r2.json', { source: 'osm', sourceRef: 'overpass:z' })
    await saveCrawlSnapshots(t.db, [a, b])
    await seen(a.key, ago(200))
    await jobKey('emit:x', ago(60))
    const first = await runCrawlRetention(t.db, { now: NOW, blobs: null })
    expect(first).toEqual({
      snapshotsDeleted: 1,
      blobsMarked: 1,
      blobsDeleted: 0,
      blobMarksCleared: 0,
      jobKeysDeleted: 1,
    })
    expect(await marks()).toEqual([a.sha256])
    const later = new Date(NOW.getTime() + 2 * DAY)
    const second = await runCrawlRetention(t.db, { now: later, blobs })
    expect(second).toMatchObject({ blobsDeleted: 1, snapshotsDeleted: 0 })
    expect(await marks()).toEqual([])
  })

  test('an invalid configuration is refused before anything runs', async () => {
    await expect(
      runCrawlRetention(t.db, { now: NOW, blobs: null, config: cfg({ batchSize: 0 }) }),
    ).rejects.toMatchObject({ field: 'batchSize' })
  })
})

describe('grants', () => {
  /** The Postgres error code of a statement run as `role` (drizzle wraps the driver error). */
  async function as(role: string, statement: string): Promise<string | null> {
    try {
      await t.db.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${role}`))
        await tx.execute(sql.raw(statement))
      })
      return null
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause
      return cause?.code ?? (e as { code?: string }).code ?? 'unknown'
    }
  }
  const DENIED = '42501'

  test('the app role cannot see stored bytes or marks', async () => {
    expect(await as('scm_app', 'select * from blob_objects')).toBe(DENIED)
    expect(await as('scm_app', 'select * from crawl_blob_gc')).toBe(DENIED)
    expect(await as('scm_crawler', 'select * from crawl_blob_gc')).toBeNull()
  })

  test('observations stay append-only: neither the crawler nor retention may delete them', async () => {
    for (const role of ['scm_crawler', 'scm_retention', 'scm_venue_writer']) {
      expect(await as(role, 'delete from observations')).toBe(DENIED)
    }
  })

  test('blob tables are force-RLS with a crawler-only policy', async () => {
    const r = await t.client.query<{ relname: string; relforcerowsecurity: boolean }>(
      `select relname, relforcerowsecurity from pg_class
       where relname in ('blob_objects', 'crawl_blob_gc') order by relname`,
    )
    expect(r.rows).toEqual([
      { relname: 'blob_objects', relforcerowsecurity: true },
      { relname: 'crawl_blob_gc', relforcerowsecurity: true },
    ])
  })
})

describe('pgContentStore', () => {
  test('concurrent puts of the same bytes store one row, both name it', async () => {
    const blobs = pgContentStore(t.db)
    const bytes = new TextEncoder().encode('same bytes')
    const [a, b] = await Promise.all([blobs.put(bytes), blobs.put(bytes)])
    expect(a.sha256).toBe(b.sha256)
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1)
    const r = await t.client.query<{ n: number }>('select count(*)::int as n from blob_objects')
    expect(r.rows[0]!.n).toBe(1)
    expect(await blobs.get(a.sha256)).toEqual(bytes)
  })

  test('the contract: get, has, delete, missing', async () => {
    const blobs = pgContentStore(t.db)
    expect(blobs.kind).toBe('postgres')
    const { sha256 } = await blobs.put(new Uint8Array([0, 1, 2, 255]))
    expect(await blobs.has(sha256)).toBe(true)
    expect(await blobs.get(sha256)).toEqual(new Uint8Array([0, 1, 2, 255]))
    await blobs.delete(sha256)
    await blobs.delete(sha256)
    expect(await blobs.has(sha256)).toBe(false)
    expect(await blobs.get(sha256)).toBeNull()
    await expect(blobs.get('nope')).rejects.toMatchObject({ code: 'blob_invalid_name' })
    await expect(blobs.has('nope')).rejects.toMatchObject({ code: 'blob_invalid_name' })
    await expect(blobs.delete('nope')).rejects.toMatchObject({ code: 'blob_invalid_name' })
  })

  test('a corrupted row reads as blob_corrupt', async () => {
    const blobs = pgContentStore(t.db)
    const { sha256 } = await blobs.put(new TextEncoder().encode('fine'))
    await t.client.query(
      `update blob_objects set data = '\\x00'::bytea, stored_size = 1 where sha256 = $1`,
      [sha256],
    )
    await expect(blobs.get(sha256)).rejects.toMatchObject({ code: 'blob_corrupt' })
  })
})
