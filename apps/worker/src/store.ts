import { recordRefStates, type Database } from '@scm/core'
import {
  adaptCrawlCell,
  adaptFrontierEntry,
  bumpCrawlRun,
  checkpointCrawlCell,
  claimCrawlCells,
  claimDueFrontier,
  completeFrontier,
  createCrawlRun,
  failCrawlCell,
  failFrontier,
  finishCrawlCell,
  getCrawlCell,
  getFrontierEntry,
  listCrawlSources,
  offerFrontier,
  recordCrawlSourceRun,
  syncCrawlSources,
  finishCrawlRun,
  getCrawlRun,
  getCrawlSnapshot,
  isCrawlJobDone,
  markCrawlJobDone,
  reserveCrawlPage,
  reserveCrawlTokens,
  reconcileCrawlItems,
  reserveHostSlot,
  saveCrawlSnapshots,
  settleCrawlTokens,
} from '@scm/core/crawler'
import {
  canonicalUrl,
  hostOf,
  type CellStore,
  type ChangeTracker,
  type CrawlStore,
  type Frontier,
  type HostLimiter,
  type SourceItemLedger,
  type SourceRegistry,
  type SourceRow,
} from '@scm/crawler'

/** The crawler's run log, snapshots and job keys in Postgres (role scm_crawler). */
export function pgCrawlStore(db: Database): CrawlStore {
  return {
    async createRun(input) {
      const r = await createCrawlRun(db, input)
      return { ...r, sourceId: r.sourceId ?? r.source }
    },
    async getRun(id) {
      const r = await getCrawlRun(db, id)
      if (!r) return null
      return {
        id: r.id,
        areaId: r.areaId,
        source: r.source,
        // Runs recorded before the registry ran a built-in source, whose id is its kind.
        sourceId: r.sourceId ?? r.source,
        dryRun: r.dryRun,
        status: r.status,
        deadlineAt: r.deadlineAt,
        jobsPending: r.jobsPending,
        reasons: r.reasons,
        errors: r.errors,
        emitted: r.emitted,
      }
    },
    bump: (id, delta) => bumpCrawlRun(db, id, delta),
    reservePage: (id) => reserveCrawlPage(db, id),
    reserveTokens: (id, estimate) => reserveCrawlTokens(db, id, estimate),
    settleTokens: (id, s) => settleCrawlTokens(db, id, s),
    async finishRun(id, status, reason) {
      const finished = await finishCrawlRun(db, id, status, reason ?? null)
      if (finished) await projectOnSource(db, id)
      return finished
    },
    saveSnapshots: (list) => saveCrawlSnapshots(db, list),
    getSnapshot: (key) => getCrawlSnapshot(db, key),
    isJobDone: (key) => isCrawlJobDone(db, key),
    markJobDone: (input) => markCrawlJobDone(db, input),
  }
}

/** Stats of a finished run copied onto its source (dry runs leave the source alone). */
async function projectOnSource(db: Database, runId: string): Promise<void> {
  const r = await getCrawlRun(db, runId)
  if (!r || r.dryRun || !r.sourceId || !r.finishedAt || r.status === 'running') return
  await recordCrawlSourceRun(db, r.sourceId, {
    runId: r.id,
    status: r.status,
    finishedAt: r.finishedAt,
    stats: {
      discovered: r.discovered,
      pagesFetched: r.pagesFetched,
      candidates: r.candidates,
      emitted: r.emitted,
      skipped: r.skipped,
      errors: r.errors,
    },
  })
}

/** Per-host pacing shared by every worker process on the same database. */
export function pgHostLimiter(db: Database): HostLimiter {
  return { reserve: (host, intervalMs) => reserveHostSlot(db, host, intervalMs) }
}

/** Per-unit discovery state in crawl_cells (role scm_crawler). */
export function pgCellStore(db: Database): CellStore {
  return {
    claim: (runId, areaId, sourceId, keys, now, opts) =>
      claimCrawlCells(db, runId, areaId, sourceId, keys, now, opts),
    get: (areaId, sourceId, key) => getCrawlCell(db, areaId, sourceId, key),
    checkpoint: (areaId, sourceId, key, runId, cursor, found) =>
      checkpointCrawlCell(db, areaId, sourceId, key, runId, cursor, found),
    finish: (areaId, sourceId, key, runId, now, recrawlDays) =>
      finishCrawlCell(db, areaId, sourceId, key, runId, now, recrawlDays),
    fail: (areaId, sourceId, key, runId, code, now) =>
      failCrawlCell(db, areaId, sourceId, key, runId, code, now),
    adapt: (areaId, sourceId, key, runId, changed, bounds, now) =>
      adaptCrawlCell(db, areaId, sourceId, key, runId, changed, bounds, now),
  }
}

/** Change detection on re-crawls (ADR 0036): crawl_ref_state and crawl_change_events. */
export function pgChangeTracker(db: Database): ChangeTracker {
  return {
    async record(input) {
      const r = await recordRefStates(db, input)
      return { compared: r.compared, firstSeen: r.firstSeen, events: r.events, byKind: r.byKind }
    },
  }
}

/** The URL frontier in crawl_frontier; URL rules (canonical form, host) are the crawler's. */
export function pgFrontier(db: Database): Frontier {
  return {
    offer(runId, offers, now, opts) {
      const rows = []
      for (const o of offers) {
        const canonical = canonicalUrl(o.url)
        if (canonical) rows.push({ ...o, canonicalUrl: canonical, host: hostOf(canonical) })
      }
      return offerFrontier(db, runId, rows, now, opts)
    },
    claimDue: (runId, filter, now, opts) => claimDueFrontier(db, runId, filter, now, opts),
    get: (id) => getFrontierEntry(db, id),
    complete: (id, runId, r, now) => completeFrontier(db, id, runId, r, now),
    fail: (id, runId, code, retryable, now) => failFrontier(db, id, runId, code, retryable, now),
    adapt: (id, runId, changed, bounds, now) =>
      adaptFrontierEntry(db, id, runId, changed, bounds, now),
  }
}

const RUN_STATUSES = new Set(['succeeded', 'failed', 'stopped'])

/** The source registry in crawl_sources. */
export function pgSourceRegistry(db: Database): SourceRegistry {
  return {
    sync: (defs) => syncCrawlSources(db, defs),
    async list() {
      const rows = await listCrawlSources(db)
      // The table's CHECKs hold the same values the crawler's schema allows.
      return rows.map((r) => ({
        ...r,
        candidateSource: r.candidateSource as SourceRow['candidateSource'],
      }))
    },
    async recordRun(sourceId, run) {
      if (!RUN_STATUSES.has(run.status)) return
      await recordCrawlSourceRun(db, sourceId, {
        ...run,
        status: run.status as 'succeeded' | 'failed' | 'stopped',
      })
    },
  }
}

/** What dataset sources listed per area (ADR 0036): crawl_source_items and its event log. */
export function pgItemLedger(db: Database): SourceItemLedger {
  return { reconcile: (input) => reconcileCrawlItems(db, input) }
}
