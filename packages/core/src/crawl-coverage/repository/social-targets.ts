import { and, asc, eq, sql } from 'drizzle-orm'
import type { SocialPlatform, SocialTargetKind } from '@scm/contract'
import type { Database } from '../../db/client'
import { crawlSocialTargets } from '../../db/crawl-coverage-schema'
import { crawlSources } from '../../db/crawl-registry-schema'
import { withCrawler } from '../../crawler/role'
import { withSocialRole } from '../../social'

/*
 * Social targets in the source registry (ADR 0036). The targets file (SOCIAL_TARGETS_FILE,
 * else the shipped default) is a seed, copied in at worker start like config/sources.json:
 * new rows as given, existing rows take everything from the file except `enabled`, so an
 * operator's switch survives deploys. Rows the file no longer lists stay (switch them off).
 * The social tick reads the enabled targets whose registry source is enabled too.
 */

export type SocialTargetDefinition = {
  id: string
  platform: SocialPlatform
  kind: SocialTargetKind
  ref: string
  areaId: string
  revisitHours: number | null
  enabled: boolean
}

export type SocialTargetRow = SocialTargetDefinition & {
  sourceId: string
  /** The registry source's switch (facebook_page or tiktok). */
  sourceEnabled: boolean
  createdAt: string
  updatedAt: string
}

/** The registry row that carries a platform's targets (config/sources.json). */
export const SOCIAL_SOURCE_ID: Record<SocialPlatform, string> = {
  facebook: 'facebook_page',
  tiktok: 'tiktok',
}

export class SocialTargetError extends Error {
  constructor(
    readonly code: 'social_source_missing' | 'social_target_conflict',
    detail = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'SocialTargetError'
  }
}

const isUniqueViolation = (e: unknown) => {
  for (let c: unknown = e; c && typeof c === 'object'; c = (c as { cause?: unknown }).cause) {
    if ((c as { code?: unknown }).code === '23505') return true
  }
  return false
}

/**
 * Copies the seed in, in one transaction. Fails with `social_source_missing` when the
 * registry has no row for a platform (sync the sources first) and `social_target_conflict`
 * when two ids name the same Page, group, profile or search.
 */
export async function syncSocialTargets(
  db: Database,
  defs: readonly SocialTargetDefinition[],
): Promise<{ inserted: number; updated: number }> {
  if (defs.length === 0) return { inserted: 0, updated: 0 }
  try {
    return await withCrawler(db, async (tx) => {
      const sources = await tx.select({ id: crawlSources.id }).from(crawlSources)
      const known = new Set(sources.map((s) => s.id))
      let inserted = 0
      let updated = 0
      for (const d of defs) {
        const sourceId = SOCIAL_SOURCE_ID[d.platform]
        if (!known.has(sourceId)) throw new SocialTargetError('social_source_missing', sourceId)
        const values = {
          id: d.id,
          sourceId,
          platform: d.platform,
          kind: d.kind,
          ref: d.ref,
          areaId: d.areaId,
          revisitHours: d.revisitHours,
          enabled: d.enabled,
        }
        const { id: _id, enabled: _enabled, ...update } = values
        const [row] = await tx
          .insert(crawlSocialTargets)
          .values(values)
          .onConflictDoUpdate({
            target: crawlSocialTargets.id,
            set: { ...update, updatedAt: sql`now()` },
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` })
        if (row?.inserted) inserted++
        else updated++
      }
      return { inserted, updated }
    })
  } catch (e) {
    if (isUniqueViolation(e)) throw new SocialTargetError('social_target_conflict')
    throw e
  }
}

type Row = typeof crawlSocialTargets.$inferSelect & { sourceEnabled: boolean }

function toRow(r: Row): SocialTargetRow {
  return {
    id: r.id,
    sourceId: r.sourceId,
    platform: r.platform as SocialPlatform,
    kind: r.kind as SocialTargetKind,
    ref: r.ref,
    areaId: r.areaId,
    revisitHours: r.revisitHours,
    enabled: r.enabled,
    sourceEnabled: r.sourceEnabled,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

const selection = {
  id: crawlSocialTargets.id,
  sourceId: crawlSocialTargets.sourceId,
  platform: crawlSocialTargets.platform,
  kind: crawlSocialTargets.kind,
  ref: crawlSocialTargets.ref,
  areaId: crawlSocialTargets.areaId,
  revisitHours: crawlSocialTargets.revisitHours,
  enabled: crawlSocialTargets.enabled,
  createdAt: crawlSocialTargets.createdAt,
  updatedAt: crawlSocialTargets.updatedAt,
  sourceEnabled: crawlSources.enabled,
}

/**
 * Targets for the social tick (scm_crawler). `activeOnly`: enabled targets of enabled
 * sources, which is what the tick crawls.
 */
export async function listSocialTargets(
  db: Database,
  opts: { activeOnly?: boolean } = {},
): Promise<SocialTargetRow[]> {
  const rows = await withCrawler(db, (tx) =>
    tx
      .select(selection)
      .from(crawlSocialTargets)
      .innerJoin(crawlSources, eq(crawlSources.id, crawlSocialTargets.sourceId))
      .where(
        opts.activeOnly
          ? and(eq(crawlSocialTargets.enabled, true), eq(crawlSources.enabled, true))
          : undefined,
      )
      .orderBy(asc(crawlSocialTargets.id)),
  )
  return rows.map(toRow)
}

/** Every target, for the owner's controls (scm_social_operator). */
export async function listSocialTargetsForOperator(db: Database): Promise<SocialTargetRow[]> {
  const rows = await withSocialRole(db, 'scm_social_operator', (tx) =>
    tx
      .select(selection)
      .from(crawlSocialTargets)
      .innerJoin(crawlSources, eq(crawlSources.id, crawlSocialTargets.sourceId))
      .orderBy(asc(crawlSocialTargets.id)),
  )
  return rows.map(toRow)
}

/** The owner's switch for one target; null for an unknown id. */
export async function setSocialTargetEnabled(
  db: Database,
  id: string,
  enabled: boolean,
): Promise<SocialTargetRow | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return null
  return withSocialRole(db, 'scm_social_operator', async (tx) => {
    const updated = await tx
      .update(crawlSocialTargets)
      .set({ enabled, updatedAt: sql`now()` })
      .where(eq(crawlSocialTargets.id, id))
      .returning({ id: crawlSocialTargets.id })
    if (updated.length === 0) return null
    const [row] = await tx
      .select(selection)
      .from(crawlSocialTargets)
      .innerJoin(crawlSources, eq(crawlSources.id, crawlSocialTargets.sourceId))
      .where(eq(crawlSocialTargets.id, id))
    return row ? toRow(row) : null
  })
}
