import { z } from 'zod'

/*
 * Crawl politeness as the config-store module `crawl_politeness` (ADR 0044). The crawler's own
 * defaults (config/sources.json rate limits, DEFAULT_HOST_INTERVALS_MS) stay where they are;
 * this module only holds operator overrides on top of them, so its defaults are empty.
 *
 *   hostIntervalsMs  minimum spacing per exact hostname (both `x` and `www.x` are matched).
 *   sources          per registry source: rate limit and recrawl days that replace the row's.
 *
 * The limits are those of crawl_sources (100 ms .. 10 min, 1 .. 3650 days). An override can
 * slow a host down or speed it up only within them; robots.txt and per-host fairness still apply.
 */

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const SOURCE_ID = /^[a-z][a-z0-9_]{1,40}$/

const interval = z.int().min(100).max(600_000)

export const CrawlPolitenessSchema = z.strictObject({
  hostIntervalsMs: z.record(z.string().regex(HOST), interval),
  sources: z.record(
    z.string().regex(SOURCE_ID),
    z.strictObject({
      rateLimitMs: interval.optional(),
      recrawlDays: z.int().min(1).max(3650).optional(),
    }),
  ),
})
export type CrawlPoliteness = z.infer<typeof CrawlPolitenessSchema>

export const DEFAULT_CRAWL_POLITENESS: CrawlPoliteness = { hostIntervalsMs: {}, sources: {} }

/** Spacing for a host: the override for it (or its `www.` twin) when set, else the fallback. */
export function politeHostInterval(p: CrawlPoliteness, host: string, fallback: number): number {
  const bare = host.toLowerCase().replace(/^www\./, '')
  return (
    p.hostIntervalsMs[host.toLowerCase()] ??
    p.hostIntervalsMs[bare] ??
    p.hostIntervalsMs[`www.${bare}`] ??
    fallback
  )
}
