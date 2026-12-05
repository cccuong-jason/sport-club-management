import type { Database } from '@scm/core'
import {
  bumpCrawlRun,
  createCrawlRun,
  finishCrawlRun,
  getCrawlRun,
  getCrawlSnapshot,
  isCrawlJobDone,
  markCrawlJobDone,
  reserveCrawlPage,
  reserveCrawlTokens,
  reserveHostSlot,
  saveCrawlSnapshot,
  settleCrawlTokens,
} from '@scm/core/crawler'
import type { Storage } from '@scm/core'
import type { BlobStore, CrawlStore, HostLimiter } from '@scm/crawler'

/** The crawler's run log, snapshots and job keys in Postgres (role scm_crawler). */
export function pgCrawlStore(db: Database): CrawlStore {
  return {
    createRun: (input) => createCrawlRun(db, input),
    async getRun(id) {
      const r = await getCrawlRun(db, id)
      if (!r) return null
      return {
        id: r.id,
        areaId: r.areaId,
        source: r.source,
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
    finishRun: (id, status, reason) => finishCrawlRun(db, id, status, reason ?? null),
    saveSnapshot: (meta) => saveCrawlSnapshot(db, meta),
    getSnapshot: (key) => getCrawlSnapshot(db, key),
    isJobDone: (key) => isCrawlJobDone(db, key),
    markJobDone: (input) => markCrawlJobDone(db, input),
  }
}

/** Per-host pacing shared by every worker process on the same database. */
export function pgHostLimiter(db: Database): HostLimiter {
  return { reserve: (host, intervalMs) => reserveHostSlot(db, host, intervalMs) }
}

export function storageBlobStore(storage: Storage): BlobStore {
  return {
    put: (k, b, t) => storage.put(k, b, t),
    get: (k) => storage.get(k),
    delete: (k) => storage.delete(k),
  }
}
