import { createHash } from 'node:crypto'
import { and, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm'
import type { VenueCandidate } from '@scm/contract'
import type { Database, Tx } from '../../db/client'
import { crawlChangeEvents, crawlRefState } from '../../db/crawl-coverage-schema'
import { uuidv7 } from '../../db/uuidv7'
import { withCrawler } from '../../crawler/role'
import { withOpsRole } from '../../ops/repository/tx'
import {
  diffTracked,
  mergeTracked,
  readTracked,
  trackedState,
  type ChangeEvent,
  type ChangeKind,
  type TrackedState,
} from '../domain/changes'

/*
 * Change detection (ADR 0036), as scm_crawler. recordRefStates() compares what one document
 * says about each source reference with the stored state, appends typed change events and
 * moves the state forward, in one transaction with the state rows locked:
 *
 * - idempotent: a reference already moved by this run and document is a no-op (a retried
 *   extract job), and events carry a dedupe key (on conflict do nothing);
 * - ordered: an observation older than the stored one is ignored (a late job cannot undo a
 *   newer reading or invent a change);
 * - race-safe: rows are locked in key order; a first sighting another transaction inserts
 *   at the same time is re-read and compared like any other row.
 */

export type RecordRefStatesInput = {
  runId: string
  sourceId: string
  areaId: string | null
  unitKey: string | null
  frontierId: string | null
  snapshotSha256: string
  observedAt: string
  candidates: readonly VenueCandidate[]
}

export type RecordRefStatesResult = {
  compared: number
  firstSeen: number
  events: number
  byKind: Record<string, number>
  /** References skipped: already recorded for this run and document, or older than stored. */
  replayed: number
  stale: number
}

const SHA = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = /^[a-z][a-z0-9_]{1,40}$/
const CRAWL_SOURCES = new Set([
  'google_places',
  'osm',
  'web_page',
  'facebook_page',
  'tiktok',
  'directory_site',
  'overture',
])

export class ChangeInputError extends Error {
  constructor(readonly code: 'invalid_change_input') {
    super(code)
    this.name = 'ChangeInputError'
  }
}

type StateRow = {
  source: string
  sourceRef: string
  tracked: unknown
  lastObservedAt: Date
  lastRunId: string
  lastSnapshotSha256: string
}

const keyOf = (source: string, ref: string) => `${source}\u0000${ref}`

export function changeDedupeKey(e: {
  source: string
  sourceRef: string
  kind: ChangeKind
  runId: string
  snapshotSha256: string
}): string {
  return createHash('sha256')
    .update([e.source, e.sourceRef, e.kind, e.runId, e.snapshotSha256].join('\n'))
    .digest('hex')
}

async function lockStates(tx: Tx, refs: { source: string; sourceRef: string }[]) {
  if (refs.length === 0) return new Map<string, StateRow>()
  const rows = await tx
    .select({
      source: crawlRefState.source,
      sourceRef: crawlRefState.sourceRef,
      tracked: crawlRefState.tracked,
      lastObservedAt: crawlRefState.lastObservedAt,
      lastRunId: crawlRefState.lastRunId,
      lastSnapshotSha256: crawlRefState.lastSnapshotSha256,
    })
    .from(crawlRefState)
    .where(
      or(
        ...refs.map((r) =>
          and(eq(crawlRefState.source, r.source), eq(crawlRefState.sourceRef, r.sourceRef)),
        ),
      ),
    )
    .orderBy(crawlRefState.source, crawlRefState.sourceRef)
    .for('update')
  return new Map(rows.map((r) => [keyOf(r.source, r.sourceRef), r]))
}

export async function recordRefStates(
  db: Database,
  input: RecordRefStatesInput,
): Promise<RecordRefStatesResult> {
  const out: RecordRefStatesResult = {
    compared: 0,
    firstSeen: 0,
    events: 0,
    byKind: {},
    replayed: 0,
    stale: 0,
  }
  if (
    !SHA.test(input.snapshotSha256) ||
    !UUID.test(input.runId) ||
    !SLUG.test(input.sourceId) ||
    Number.isNaN(Date.parse(input.observedAt)) ||
    (input.frontierId !== null && !UUID.test(input.frontierId))
  ) {
    throw new ChangeInputError('invalid_change_input')
  }
  // One state per reference: a page listing one venue twice is read as one statement.
  const byRef = new Map<
    string,
    { source: string; sourceRef: string; state: TrackedState; evidenceHash: string | null }
  >()
  const grouped = new Map<string, VenueCandidate['observations'][number][]>()
  for (const c of input.candidates) {
    if (!CRAWL_SOURCES.has(c.source)) continue
    const k = keyOf(c.source, c.sourceRef)
    grouped.set(k, [...(grouped.get(k) ?? []), ...c.observations])
    byRef.set(k, {
      source: c.source,
      sourceRef: c.sourceRef,
      state: trackedState([]),
      evidenceHash: null,
    })
  }
  for (const [k, obs] of grouped) {
    const ref = byRef.get(k)!
    ref.state = trackedState(obs)
    ref.evidenceHash = statusEvidence(obs)
  }
  const refs = [...byRef.values()].sort((a, b) =>
    keyOf(a.source, a.sourceRef) < keyOf(b.source, b.sourceRef) ? -1 : 1,
  )
  if (refs.length === 0) return out

  const observedAt = new Date(input.observedAt)
  await withCrawler(db, async (tx) => {
    const locked = await lockStates(tx, refs)
    for (const ref of refs) {
      const k = keyOf(ref.source, ref.sourceRef)
      let row = locked.get(k)
      if (!row) {
        // First sighting: insert the baseline. If another transaction inserted it meanwhile,
        // the insert waits for it, does nothing, and we compare with its row instead.
        const inserted = await tx
          .insert(crawlRefState)
          .values({
            source: ref.source,
            sourceRef: ref.sourceRef,
            sourceId: input.sourceId,
            tracked: ref.state,
            lastObservedAt: observedAt,
            lastRunId: input.runId,
            lastSnapshotSha256: input.snapshotSha256,
          })
          .onConflictDoNothing()
          .returning({ source: crawlRefState.source })
        if (inserted.length === 1) {
          out.firstSeen++
          // A closure or opening hint is news even on first sight.
          await appendEvents(tx, input, ref, diffTracked(null, ref.state), out)
          continue
        }
        // Rows are never deleted (no DELETE grant), so the winner's row is there.
        row = (await lockStates(tx, [ref])).get(k)!
      }
      if (row.lastRunId === input.runId && row.lastSnapshotSha256 === input.snapshotSha256) {
        out.replayed++
        continue
      }
      if (observedAt.getTime() < row.lastObservedAt.getTime()) {
        out.stale++
        continue
      }
      out.compared++
      const prev = readTracked(row.tracked)
      const events = diffTracked(prev, ref.state)
      await appendEvents(tx, input, ref, events, out)
      await tx
        .update(crawlRefState)
        .set({
          sourceId: input.sourceId,
          tracked: mergeTracked(prev, ref.state),
          lastObservedAt: observedAt,
          lastRunId: input.runId,
          lastSnapshotSha256: input.snapshotSha256,
          ...(events.length
            ? { changeCount: sql`${crawlRefState.changeCount} + 1`, lastChangedAt: observedAt }
            : {}),
          updatedAt: sql`now()`,
        })
        .where(
          and(eq(crawlRefState.source, ref.source), eq(crawlRefState.sourceRef, ref.sourceRef)),
        )
    }
  })
  return out
}

const SHA_HEX = /^[0-9a-f]{64}$/

/**
 * The evidence hash of the text that stated a status (ADR 0040): the smallest hash among the
 * reference's status observations (a social post's text hash), so two copies of one text in
 * two groups are one witness for the closure rule. Null when none carries one.
 */
export function statusEvidence(
  observations: readonly VenueCandidate['observations'][number][],
): string | null {
  const hashes = observations
    .filter((o) => o.field === 'status' && typeof o.evidenceHash === 'string')
    .map((o) => o.evidenceHash!.toLowerCase())
    .filter((h) => SHA_HEX.test(h))
    .sort()
  return hashes[0] ?? null
}

async function appendEvents(
  tx: Tx,
  input: RecordRefStatesInput,
  ref: { source: string; sourceRef: string; evidenceHash: string | null },
  events: ChangeEvent[],
  out: RecordRefStatesResult,
) {
  if (events.length === 0) return
  const rows = events.map((e) => ({
    id: uuidv7(),
    dedupeKey: changeDedupeKey({ ...ref, kind: e.kind, ...input }),
    source: ref.source,
    sourceRef: ref.sourceRef,
    sourceId: input.sourceId,
    areaId: input.areaId,
    unitKey: input.unitKey,
    frontierId: input.frontierId,
    runId: input.runId,
    kind: e.kind,
    before: e.before ?? null,
    after: e.after ?? null,
    // Status hints carry the text identity; other changes do not need it.
    evidenceHash: e.kind === 'closure_hint' || e.kind === 'opening_hint' ? ref.evidenceHash : null,
    observedAt: new Date(input.observedAt),
    snapshotSha256: input.snapshotSha256,
  }))
  const written = await tx
    .insert(crawlChangeEvents)
    .values(rows)
    .onConflictDoNothing()
    .returning({ kind: crawlChangeEvents.kind })
  for (const w of written) {
    out.events++
    out.byKind[w.kind] = (out.byKind[w.kind] ?? 0) + 1
  }
}

// ---- reads ---------------------------------------------------------------------------------

export type CrawlChangeView = {
  id: string
  kind: ChangeKind
  source: string
  sourceRef: string
  sourceId: string
  areaId: string | null
  before: unknown
  after: unknown
  observedAt: string
  detectedAt: string
}

export type ListCrawlChangesInput = {
  sourceId?: string
  kind?: ChangeKind
  /** Cursor: the id of the last item of the previous page (UUIDv7, newest first). */
  before?: string
  limit: number
}

/** Change events, newest first (operators, as scm_ops_reader). */
export async function listCrawlChanges(
  db: Database,
  q: ListCrawlChangesInput,
): Promise<{ items: CrawlChangeView[]; next: string | null }> {
  const limit = Math.max(1, Math.min(200, Math.floor(q.limit)))
  const where: SQL[] = []
  if (q.sourceId) where.push(eq(crawlChangeEvents.sourceId, q.sourceId))
  if (q.kind) where.push(eq(crawlChangeEvents.kind, q.kind))
  if (q.before) {
    if (!UUID.test(q.before)) return { items: [], next: null }
    where.push(lt(crawlChangeEvents.id, q.before))
  }
  const rows = await withOpsRole(db, 'scm_ops_reader', (tx) =>
    tx
      .select()
      .from(crawlChangeEvents)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(crawlChangeEvents.id))
      .limit(limit + 1),
  )
  const page = rows.slice(0, limit)
  return {
    items: page.map((r) => ({
      id: r.id,
      kind: r.kind as ChangeKind,
      source: r.source,
      sourceRef: r.sourceRef,
      sourceId: r.sourceId,
      areaId: r.areaId,
      before: r.before,
      after: r.after,
      observedAt: r.observedAt.toISOString(),
      detectedAt: r.detectedAt.toISOString(),
    })),
    next: rows.length > limit ? page[page.length - 1]!.id : null,
  }
}
