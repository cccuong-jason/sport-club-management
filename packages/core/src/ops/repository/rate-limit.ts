import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { rowsOf } from '../../venue-truth/repository/tx'
import {
  assertPolicy,
  slidingDecision,
  windowStartOf,
  type RateLimiter,
  type RateLimitPolicy,
} from '../domain/rate-limit'
import { withOpsRole } from './tx'

/*
 * The shared rate limiter (ADR 0031). One atomic upsert counts the request in the
 * current window (`count = count + 1 ... returning`), so any number of API instances
 * share each budget exactly; the previous window's count weights the sliding estimate.
 * Keys are stored as sha256 hashes. Runs as scm_app with no club context.
 */

const SCOPE_RE = /^[a-z0-9_.:-]{1,64}$/

/** sha256, base64url without padding: 43 characters. */
export const rateKeyHash = (key: string) => createHash('sha256').update(key).digest('base64url')

export function pgRateLimiter(
  db: Database,
  opts: RateLimitPolicy & { scope: string },
): RateLimiter {
  assertPolicy(opts)
  if (!SCOPE_RE.test(opts.scope)) throw new RangeError('scope must match ^[a-z0-9_.:-]{1,64}$')
  return {
    async take(key, nowMs) {
      const hash = rateKeyHash(key)
      const start = windowStartOf(nowMs, opts.windowMs)
      const windowStart = new Date(start)
      const previousStart = new Date(start - opts.windowMs)
      const expiresAt = new Date(start + 2 * opts.windowMs)
      const [row] = await withOpsRole(db, 'scm_app', async (tx) =>
        rowsOf<{ current: number | string; previous: number | string | null }>(
          await tx.execute(sql`
            with cur as (
              insert into rate_limit_buckets (scope, key_hash, window_start, count, expires_at)
              values (${opts.scope}, ${hash}, ${windowStart.toISOString()}::timestamptz, 1,
                ${expiresAt.toISOString()}::timestamptz)
              on conflict (scope, key_hash, window_start)
                do update set count = rate_limit_buckets.count + 1
              returning count
            )
            select (select count from cur) as current,
              (select count from rate_limit_buckets
                where scope = ${opts.scope} and key_hash = ${hash}
                  and window_start = ${previousStart.toISOString()}::timestamptz) as previous`),
        ),
      )
      return slidingDecision(
        opts,
        nowMs,
        // The upsert always returns the current count.
        Number(row!.current),
        row!.previous === null ? 0 : Number(row!.previous),
      )
    },
  }
}

/** Deletes buckets that no longer count, in batches. Returns how many went. */
export async function cleanupRateLimitBuckets(
  db: Database,
  opts: { now?: Date; batchSize?: number; maxBatches?: number } = {},
): Promise<{ deleted: number }> {
  const now = (opts.now ?? new Date()).toISOString()
  const batch = opts.batchSize ?? 5000
  const max = opts.maxBatches ?? 100
  let deleted = 0
  for (let i = 0; i < max; i++) {
    const n = await withOpsRole(db, 'scm_app', async (tx) => {
      const rows = rowsOf<{ scope: string }>(
        await tx.execute(sql`
          delete from rate_limit_buckets b
          using (select scope, key_hash, window_start from rate_limit_buckets
                 where expires_at <= ${now}::timestamptz
                 order by expires_at limit ${batch}) old
          where b.scope = old.scope and b.key_hash = old.key_hash and b.window_start = old.window_start
          returning b.scope`),
      )
      return rows.length
    })
    deleted += n
    if (n < batch) break
  }
  return { deleted }
}
