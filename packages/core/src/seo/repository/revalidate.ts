import { DomainEventParams } from '@scm/contract'
import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { domainEvents, outboxPending } from '../../db/outbox-schema'
import { retryDelayMs } from '../../notifications/domain/backoff'
import { withNotifier } from '../../notifications/repository/tx'
import { revalidationFor, type SeoEvent } from '../domain/tags'
import { RevalidateError, type Revalidator } from '../revalidator'

/*
 * The seo_revalidate outbox consumer (ADR 0043). Runs as scm_notifier, the outbox consumer
 * role. Takes a batch of due rows (SKIP LOCKED, so two workers never send the same batch),
 * turns their events into one set of tags and paths, sends one request, and deletes the rows.
 * A failure backs the whole batch off (like notifications) and parks it after
 * SEO_MAX_ATTEMPTS; an event whose params do not parse is parked at once. Without a
 * revalidator (no SEO_REVALIDATE_URL) the rows are drained: pages then expire by time.
 */

export const SEO_CONSUMER = 'seo_revalidate'
export const SEO_MAX_ATTEMPTS = 8
const RETRY = { baseMs: 10_000, capMs: 30 * 60_000, maxAttempts: SEO_MAX_ATTEMPTS }

export type SeoRevalidateOptions = {
  revalidator: Revalidator | null
  now?: Date
  /** Events per request. */
  batchSize?: number
  /** Requests per run. */
  maxBatches?: number
}

export type SeoRevalidateResult = {
  events: number
  requests: number
  tags: number
  paths: number
  /** Drained without a request (no revalidator configured). */
  skipped: number
  failed: number
  parked: number
}

export async function dispatchSeoRevalidation(
  db: Database,
  o: SeoRevalidateOptions,
): Promise<SeoRevalidateResult> {
  const r: SeoRevalidateResult = {
    events: 0,
    requests: 0,
    tags: 0,
    paths: 0,
    skipped: 0,
    failed: 0,
    parked: 0,
  }
  const batchSize = o.batchSize ?? 200
  for (let b = 0; b < (o.maxBatches ?? 20); b++) {
    const now = o.now ?? new Date()
    const outcome = await withNotifier(db, async (tx) => {
      const due = await tx
        .select()
        .from(outboxPending)
        .where(
          and(
            eq(outboxPending.consumer, SEO_CONSUMER),
            isNull(outboxPending.failedAt),
            lte(outboxPending.availableAt, now),
          ),
        )
        .orderBy(asc(outboxPending.availableAt), asc(outboxPending.eventId))
        .limit(batchSize)
        .for('update', { skipLocked: true })
      if (due.length === 0) return 'empty' as const
      const ids = due.map((d) => d.eventId)
      const rows = await tx.select().from(domainEvents).where(inArray(domainEvents.id, ids))
      const events: SeoEvent[] = []
      const bad: string[] = []
      for (const row of rows) {
        if (row.code === 'venue.page_changed' || row.code === 'venue.merged') {
          const p = DomainEventParams[row.code].safeParse(row.params)
          if (p.success) {
            events.push({ code: row.code, params: p.data } as SeoEvent)
            continue
          }
        }
        bad.push(row.id)
      }
      const mine = (eventIds: string[]) =>
        and(eq(outboxPending.consumer, SEO_CONSUMER), inArray(outboxPending.eventId, eventIds))
      if (bad.length > 0) {
        await tx
          .update(outboxPending)
          .set({ attempts: 1, lastErrorCode: 'invalid_params', failedAt: now })
          .where(mine(bad))
        r.parked += bad.length
      }
      const good = ids.filter((id) => !bad.includes(id))
      if (good.length === 0) return 'done' as const
      const plan = revalidationFor(events)
      if (!o.revalidator) {
        await tx.delete(outboxPending).where(mine(good))
        r.events += good.length
        r.skipped += good.length
        return 'done' as const
      }
      try {
        await o.revalidator.revalidate(plan)
      } catch (e) {
        const code = e instanceof RevalidateError ? e.code : 'revalidate_failed'
        for (const d of due.filter((x) => good.includes(x.eventId))) {
          const attempts = d.attempts + 1
          await tx
            .update(outboxPending)
            .set({
              attempts,
              lastErrorCode: code,
              availableAt: new Date(now.getTime() + retryDelayMs(attempts, RETRY, 0.5)),
              failedAt: attempts >= SEO_MAX_ATTEMPTS ? now : null,
            })
            .where(mine([d.eventId]))
          if (attempts >= SEO_MAX_ATTEMPTS) r.parked++
        }
        r.failed += good.length
        return 'failed' as const
      }
      await tx.delete(outboxPending).where(mine(good))
      r.events += good.length
      r.requests++
      r.tags += plan.tags.length
      r.paths += plan.paths.length
      return due.length < batchSize ? ('empty' as const) : ('done' as const)
    })
    if (outcome !== 'done') break
  }
  return r
}
