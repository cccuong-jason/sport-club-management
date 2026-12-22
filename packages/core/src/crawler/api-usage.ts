import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { crawlApiUsage } from '../db/crawler-schema'
import { withCrawler } from './role'

/*
 * Caps of paid discovery APIs (Exa, ADR 0058): a call is allowed only after its worst-case
 * cost fits the day's budget and the run has requests left. Both rows are locked in one
 * transaction (day first), so parallel workers cannot overshoot either cap.
 */

export type ApiReservation = { provider: string; day: string; runId: string; costMicros: number }
export type ApiLimits = { maxRequestsPerRun: number; dailyCostMicros: number }
export type ApiReserveResult = 'ok' | 'budget_requests' | 'budget_cost'

const scopes = (r: Pick<ApiReservation, 'day' | 'runId'>) => ({
  day: `day:${r.day}`,
  run: `run:${r.runId}`,
})

const amount = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Expected a cost in whole micro-dollars')
  return n
}

export async function reserveApiCall(
  db: Database,
  r: ApiReservation,
  limits: ApiLimits,
): Promise<ApiReserveResult> {
  const cost = amount(r.costMicros)
  const s = scopes(r)
  return withCrawler(db, async (tx) => {
    const lock = async (scope: string) => {
      await tx.insert(crawlApiUsage).values({ provider: r.provider, scope }).onConflictDoNothing()
      const [row] = await tx
        .select()
        .from(crawlApiUsage)
        .where(and(eq(crawlApiUsage.provider, r.provider), eq(crawlApiUsage.scope, scope)))
        .for('update')
      return row!
    }
    const day = await lock(s.day)
    const run = await lock(s.run)
    if (run.requests + 1 > limits.maxRequestsPerRun) return 'budget_requests'
    if (day.costMicros + cost > limits.dailyCostMicros) return 'budget_cost'
    for (const scope of [s.day, s.run]) {
      await tx
        .update(crawlApiUsage)
        .set({
          requests: sql`${crawlApiUsage.requests} + 1`,
          costMicros: sql`${crawlApiUsage.costMicros} + ${cost}::bigint`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(crawlApiUsage.provider, r.provider), eq(crawlApiUsage.scope, scope)))
    }
    return 'ok'
  })
}

/** Replaces a call's reservation by what it really cost. The request stays counted. */
export async function settleApiCall(
  db: Database,
  r: ApiReservation,
  actualMicros: number,
): Promise<void> {
  const diff = amount(actualMicros) - amount(r.costMicros)
  if (diff === 0) return
  const s = scopes(r)
  await withCrawler(db, async (tx) => {
    for (const scope of [s.day, s.run]) {
      await tx
        .update(crawlApiUsage)
        .set({
          costMicros: sql`greatest(0, ${crawlApiUsage.costMicros} + ${diff}::bigint)`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(crawlApiUsage.provider, r.provider), eq(crawlApiUsage.scope, scope)))
    }
  })
}

/** What a provider used on a local day (or in a run); zeros when nothing was recorded. */
export async function getApiUsage(
  db: Database,
  provider: string,
  scope: { day: string } | { runId: string },
): Promise<{ requests: number; costMicros: number }> {
  const key = 'day' in scope ? `day:${scope.day}` : `run:${scope.runId}`
  const [row] = await withCrawler(db, (tx) =>
    tx
      .select()
      .from(crawlApiUsage)
      .where(and(eq(crawlApiUsage.provider, provider), eq(crawlApiUsage.scope, key))),
  )
  return { requests: row?.requests ?? 0, costMicros: row?.costMicros ?? 0 }
}
