import {
  adaptRecrawl,
  dueAfter,
  INITIAL_ADAPT_STATE,
  type AdaptState,
  type RecrawlBounds,
} from './schedule'

/*
 * Per-unit discovery state (crawl_cells): one row per (area, source, unit). A unit is a grid
 * cell, a locality or the whole area. A run claims the units that are due with a lease, saves a
 * cursor as discovery goes, and marks them done (due again after the source's recrawl days)
 * or failed (due again after a backoff, keeping the cursor so the next attempt resumes).
 * That makes a nationwide crawl resumable (stopped runs leave units due) and incremental
 * (finished units are skipped until due).
 *
 * Interface plus an in-memory version; the worker binds the Postgres one.
 */

export type CellStatus = 'pending' | 'running' | 'done' | 'failed'

export type CellState = {
  areaId: string
  sourceId: string
  cellKey: string
  status: CellStatus
  cursor: unknown
  attempts: number
  dueAt: string | null
  leaseRunId: string | null
  leaseUntil: string | null
  lastRunId: string | null
  lastErrorCode: string | null
  /** Refs found by the last finished discovery of the unit. */
  found: number
  finishedAt: string | null
} & Omit<AdaptState, 'priority'>

export type CellClaimOptions = {
  leaseMinutes: number
  /** Claim units that are not due yet (a manual run); a live lease still wins. */
  force: boolean
  /** Most units in one claim; the rest stay due for the next run. */
  limit?: number
}

export type CellClaim = { claimed: string[]; notDue: number; deferred: number }

export const CELL_POLICY = {
  leaseMinutes: 60,
  backoffBaseMinutes: 60,
  backoffMaxMinutes: 7 * 24 * 60,
  /**
   * A finished unit due within this many minutes counts as due: a weekly schedule fires a
   * little before seven days have passed since the last run finished, and must not skip a
   * week. Failure backoffs get no grace.
   */
  dueGraceMinutes: 6 * 60,
} as const

export function cellBackoffMinutes(attempts: number): number {
  const p = CELL_POLICY
  return Math.min(p.backoffBaseMinutes * 2 ** Math.max(0, attempts - 1), p.backoffMaxMinutes)
}

export interface CellStore {
  /**
   * Creates rows for unseen keys and claims the due ones for the run, in key order, at most
   * `limit`. Says how many were not due and how many were due but over the limit.
   */
  claim(
    runId: string,
    areaId: string,
    sourceId: string,
    keys: string[],
    now: Date,
    opts: CellClaimOptions,
  ): Promise<CellClaim>
  get(areaId: string, sourceId: string, key: string): Promise<CellState | null>
  /** Saves the cursor (only while the run holds the lease). */
  checkpoint(
    areaId: string,
    sourceId: string,
    key: string,
    runId: string,
    cursor: unknown,
    found: number,
  ): Promise<void>
  finish(
    areaId: string,
    sourceId: string,
    key: string,
    runId: string,
    now: Date,
    recrawlDays: number,
  ): Promise<void>
  fail(
    areaId: string,
    sourceId: string,
    key: string,
    runId: string,
    code: string,
    now: Date,
  ): Promise<void>
  /**
   * The run's change outcome for a unit (ADR 0036): adapts its interval once per run. A
   * finished unit's due time moves; a running one keeps the interval for finish(). False
   * when the unit is unknown or another run claimed it since.
   */
  adapt(
    areaId: string,
    sourceId: string,
    key: string,
    runId: string,
    changed: boolean,
    bounds: RecrawlBounds,
    now: Date,
  ): Promise<boolean>
}

/** Hours until a finished unit is due: its own interval, else the source's days. */
export const finishedHours = (c: Pick<CellState, 'recrawlHours'>, recrawlDays: number) =>
  c.recrawlHours ?? recrawlDays * 24

const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000).toISOString()

/** Shared rule: may this unit be claimed now? */
export function cellClaimable(c: CellState, now: Date, force: boolean): boolean {
  const t = now.getTime()
  if (c.status === 'running') return c.leaseUntil === null || Date.parse(c.leaseUntil) <= t
  if (force) return true
  const grace = c.status === 'done' ? CELL_POLICY.dueGraceMinutes * 60_000 : 0
  return c.dueAt === null || Date.parse(c.dueAt) <= t + grace
}

export function memoryCellStore(): CellStore & { cells: Map<string, CellState> } {
  const cells = new Map<string, CellState>()
  const k = (a: string, s: string, c: string) => `${a}\u0000${s}\u0000${c}`
  const held = (c: CellState | undefined, runId: string): c is CellState =>
    Boolean(c && c.status === 'running' && c.leaseRunId === runId)

  return {
    cells,
    async claim(runId, areaId, sourceId, keys, now, opts) {
      const out: CellClaim = { claimed: [], notDue: 0, deferred: 0 }
      for (const key of [...new Set(keys)]) {
        const id = k(areaId, sourceId, key)
        const c: CellState = cells.get(id) ?? {
          areaId,
          sourceId,
          cellKey: key,
          status: 'pending',
          cursor: null,
          attempts: 0,
          dueAt: null,
          leaseRunId: null,
          leaseUntil: null,
          lastRunId: null,
          lastErrorCode: null,
          found: 0,
          finishedAt: null,
          ...INITIAL_ADAPT_STATE,
        }
        if (!cells.has(id)) cells.set(id, c)
        if (!cellClaimable(c, now, opts.force)) {
          out.notDue++
          continue
        }
        if (opts.limit !== undefined && out.claimed.length >= opts.limit) {
          out.deferred++
          continue
        }
        cells.set(id, {
          ...c,
          status: 'running',
          leaseRunId: runId,
          leaseUntil: addMinutes(now, opts.leaseMinutes),
          lastRunId: runId,
        })
        out.claimed.push(key)
      }
      return out
    },
    async get(a, s, key) {
      return cells.get(k(a, s, key)) ?? null
    },
    async checkpoint(a, s, key, runId, cursor, found) {
      const c = cells.get(k(a, s, key))
      if (!held(c, runId)) return
      cells.set(k(a, s, key), { ...c, cursor, found: c.found + found })
    },
    async finish(a, s, key, runId, now, recrawlDays) {
      const c = cells.get(k(a, s, key))
      if (!held(c, runId)) return
      cells.set(k(a, s, key), {
        ...c,
        status: 'done',
        cursor: null,
        attempts: 0,
        dueAt: addMinutes(now, finishedHours(c, recrawlDays) * 60),
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: null,
        finishedAt: now.toISOString(),
      })
    },
    async fail(a, s, key, runId, code, now) {
      const c = cells.get(k(a, s, key))
      if (!held(c, runId)) return
      const attempts = c.attempts + 1
      cells.set(k(a, s, key), {
        ...c,
        status: 'failed',
        attempts,
        dueAt: addMinutes(now, cellBackoffMinutes(attempts)),
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: code,
      })
    },
    async adapt(a, s, key, runId, changed, bounds, now) {
      const c = cells.get(k(a, s, key))
      if (!c || c.lastRunId !== runId) return false
      const r = adaptRecrawl(c, { runId, changed, bounds, now })
      if (!r.write) return true
      const next = { ...c, ...r.state }
      if (c.status === 'done') next.dueAt = dueAfter(c.finishedAt, next.recrawlHours!, now)
      cells.set(k(a, s, key), next)
      return true
    },
  }
}
