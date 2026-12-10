import { asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { crawlSources } from '../../db/crawl-registry-schema'
import { DEFAULT_CRAWL_POLITENESS, type CrawlPoliteness } from '../../crawler/politeness'
import { hasRole, type OpsActor } from '../domain/actor'
import { OpsPortalError } from '../domain/errors'
import { audit, withOpsPortal } from './tx'

/*
 * The source registry as the portal shows it (ADR 0044): the row, the values the worker really
 * uses once the `crawl_politeness` overrides are applied, and licence and attribution from the
 * row's settings (e.g. ODbL for OSM data, ADR 0038).
 */

export type OpsSource = {
  id: string
  adapter: string
  candidateSource: string
  description: string
  baseUrl: string | null
  host: string | null
  robotsPolicy: string
  enabled: boolean
  granularity: string
  priority: number
  /** The registry's values (config/sources.json). */
  rateLimitMs: number
  recrawlDays: number
  /** What the worker uses: the crawl_politeness override when there is one. */
  effectiveRateLimitMs: number
  effectiveRecrawlDays: number
  /** Spacing override for the source's host, when one is set. */
  hostIntervalMs: number | null
  licence: string | null
  licenceUrl: string | null
  attribution: string | null
  lastRunId: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastStats: Record<string, number>
  updatedAt: string
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

function toView(r: typeof crawlSources.$inferSelect, p: CrawlPoliteness): OpsSource {
  const o = p.sources[r.id] ?? {}
  const host = hostOf(r.baseUrl)
  const bare = host?.replace(/^www\./, '') ?? null
  const hostIntervalMs =
    host && bare
      ? (p.hostIntervalsMs[host] ??
        p.hostIntervalsMs[bare] ??
        p.hostIntervalsMs[`www.${bare}`] ??
        null)
      : null
  return {
    id: r.id,
    adapter: r.adapter,
    candidateSource: r.candidateSource,
    description: r.description,
    baseUrl: r.baseUrl,
    host,
    robotsPolicy: r.robotsPolicy,
    enabled: r.enabled,
    granularity: r.granularity,
    priority: r.priority,
    rateLimitMs: r.rateLimitMs,
    recrawlDays: r.recrawlDays,
    effectiveRateLimitMs: o.rateLimitMs ?? r.rateLimitMs,
    effectiveRecrawlDays: o.recrawlDays ?? r.recrawlDays,
    hostIntervalMs,
    licence: str(r.settings.licence),
    licenceUrl: str(r.settings.licenceUrl),
    attribution: str(r.settings.attribution),
    lastRunId: r.lastRunId,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    lastStatus: r.lastStatus,
    lastStats: r.lastStats,
    updatedAt: r.updatedAt.toISOString(),
  }
}

export async function listOpsSources(
  db: Database,
  politeness: CrawlPoliteness = DEFAULT_CRAWL_POLITENESS,
): Promise<OpsSource[]> {
  const rows = await withOpsPortal(db, (tx) =>
    tx.select().from(crawlSources).orderBy(asc(crawlSources.id)),
  )
  return rows.map((r) => toView(r, politeness))
}

/** The operator's switch, audited with the state before and after. Idempotent. */
export async function setOpsSourceEnabled(
  db: Database,
  actor: OpsActor,
  id: string,
  enabled: boolean,
  politeness: CrawlPoliteness = DEFAULT_CRAWL_POLITENESS,
): Promise<OpsSource> {
  if (!hasRole(actor.role, 'operator')) throw new OpsPortalError('forbidden')
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx
      .select()
      .from(crawlSources)
      .where(eq(crawlSources.id, id))
      .for('update')
    if (!before) throw new OpsPortalError('unknown_source')
    if (before.enabled === enabled) return toView(before, politeness)
    const [after] = await tx
      .update(crawlSources)
      .set({ enabled, updatedAt: sql`now()` })
      .where(eq(crawlSources.id, id))
      .returning()
    await audit(tx, actor, {
      action: enabled ? 'crawl_source_enabled' : 'crawl_source_disabled',
      targetType: 'crawl_source',
      targetId: id,
      before: { enabled: before.enabled },
      after: { enabled },
    })
    return toView(after!, politeness)
  })
}
