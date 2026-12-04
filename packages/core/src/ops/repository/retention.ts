import { sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { JOB_NAMES } from '../domain/jobs'
import {
  archiveKey,
  DEFAULT_RETENTION,
  retentionCutoffs,
  uuidv7Floor,
  validateRetention,
  type RetentionConfig,
  type RetentionTable,
} from '../domain/retention'
import type { RetentionArchive } from '../archive'
import { rowsOf } from '../../venue-truth/repository/tx'
import { withOpsRole } from './tx'

/*
 * Retention (ADR 0031), as scm_retention, the only role that may delete history. Each
 * table is walked oldest first in batches; a batch is selected in one short transaction,
 * handed to the archive (when there is one) and deleted in another, re-checking the same
 * conditions, so rows that changed in between (an event that got new consumer work) stay.
 *
 * - domain_events: older than the cutoff and no outbox_pending row (every consumer done;
 *   parked failures stay for an operator). UUIDv7 ids follow occurred_at, so the walk
 *   uses the primary key. The generator is monotonic, so an id is never older than its
 *   row: the id bound can only delay a delete, never bring it forward.
 * - notification_delivery_attempts: started before the cutoff (started_at index).
 * - notification_deliveries: created before the cutoff (UUIDv7 key), finished, and last
 *   changed before it. A summary is newer than the deliveries it carries (no FK links them).
 *   Their attempts go with them (FK cascade).
 * - job_runs: started before the cutoff, per job ((job, started_at) index).
 */

export type RetentionResult = Record<RetentionTable, number> & { archivedBatches: number }

type Batch = { ids: string[]; rows: Record<string, unknown>[] }

type Plan = {
  table: RetentionTable
  /** Selects up to `limit` candidate rows, oldest first (row as JSON plus its id). */
  select: (limit: number) => SQL
  /** Deletes those ids that still qualify; returns their ids. */
  remove: (ids: string[]) => SQL
}

const idList = (ids: string[]) =>
  sql`array[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`

function plans(now: Date, c: RetentionConfig): Plan[] {
  const cut = retentionCutoffs(now, c)
  const events = cut.domain_events.toISOString()
  const eventsFloor = uuidv7Floor(cut.domain_events)
  const attempts = cut.notification_delivery_attempts.toISOString()
  const deliveries = cut.notification_deliveries.toISOString()
  const deliveriesFloor = uuidv7Floor(cut.notification_deliveries)
  const runs = cut.job_runs.toISOString()
  const eventDone = sql`not exists (select 1 from outbox_pending p where p.event_id = e.id)`
  const finished = sql`d.status in ('sent', 'failed', 'cancelled', 'digested')`
  return [
    {
      table: 'domain_events',
      select: (limit) => sql`
        select e.id, to_jsonb(e) as row from domain_events e
        where e.id < ${eventsFloor}::uuid and e.occurred_at < ${events}::timestamptz and ${eventDone}
        order by e.id limit ${limit}`,
      remove: (ids) => sql`
        delete from domain_events e
        where e.id = any(${idList(ids)}) and e.occurred_at < ${events}::timestamptz and ${eventDone}
        returning e.id`,
    },
    {
      table: 'notification_delivery_attempts',
      select: (limit) => sql`
        select a.id, to_jsonb(a) as row from notification_delivery_attempts a
        where a.started_at < ${attempts}::timestamptz
        order by a.started_at, a.id limit ${limit}`,
      remove: (ids) => sql`
        delete from notification_delivery_attempts a
        where a.id = any(${idList(ids)}) and a.started_at < ${attempts}::timestamptz
        returning a.id`,
    },
    {
      table: 'notification_deliveries',
      select: (limit) => sql`
        select d.id, to_jsonb(d) as row from notification_deliveries d
        where d.id < ${deliveriesFloor}::uuid and ${finished}
          and d.updated_at < ${deliveries}::timestamptz
        order by d.id limit ${limit}`,
      remove: (ids) => sql`
        delete from notification_deliveries d
        where d.id = any(${idList(ids)}) and ${finished}
          and d.updated_at < ${deliveries}::timestamptz
        returning d.id`,
    },
    {
      table: 'job_runs',
      select: (limit) => sql`
        select r.id, to_jsonb(r) as row from (
          ${sql.join(
            JOB_NAMES.map(
              (job) => sql`(select * from job_runs where job = ${job}
                and started_at < ${runs}::timestamptz order by started_at, id limit ${limit})`,
            ),
            sql` union all `,
          )}
        ) r order by r.started_at, r.id limit ${limit}`,
      remove: (ids) => sql`
        delete from job_runs r
        where r.id = any(${idList(ids)}) and r.started_at < ${runs}::timestamptz
        returning r.id`,
    },
  ]
}

async function selectBatch(tx: Tx, plan: Plan, limit: number): Promise<Batch> {
  const rows = rowsOf<{ id: string; row: Record<string, unknown> }>(
    await tx.execute(plan.select(limit)),
  )
  return {
    ids: rows.map((r) => r.id),
    // Both drivers (postgres.js, PGlite) return jsonb parsed.
    rows: rows.map((r) => r.row),
  }
}

/** Deletes what is past its retention, oldest first, at most maxBatches per table. */
export async function runRetention(
  db: Database,
  opts: { now?: Date; config?: RetentionConfig; archive?: RetentionArchive | null } = {},
): Promise<RetentionResult> {
  const now = opts.now ?? new Date()
  const config = validateRetention(opts.config ?? DEFAULT_RETENTION)
  const result: RetentionResult = {
    domain_events: 0,
    notification_delivery_attempts: 0,
    notification_deliveries: 0,
    job_runs: 0,
    archivedBatches: 0,
  }
  for (const plan of plans(now, config)) {
    for (let i = 0; i < config.maxBatches; i++) {
      const batch = await withOpsRole(db, 'scm_retention', (tx) =>
        selectBatch(tx, plan, config.batchSize),
      )
      if (batch.ids.length === 0) break
      if (opts.archive) {
        await opts.archive.put(
          plan.table,
          archiveKey(plan.table, batch.ids[0]!, batch.ids[batch.ids.length - 1]!),
          batch.rows,
        )
        result.archivedBatches++
      }
      const removed = await withOpsRole(db, 'scm_retention', async (tx) =>
        rowsOf<{ id: string }>(await tx.execute(plan.remove(batch.ids))),
      )
      result[plan.table] += removed.length
      if (batch.ids.length < config.batchSize) break
    }
  }
  return result
}
