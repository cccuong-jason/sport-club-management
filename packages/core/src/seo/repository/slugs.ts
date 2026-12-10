import { inArray, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { venueSlugs } from '../../db/seo-schema'
import { venues } from '../../db/venue-schema'
import { isUniqueViolation } from '../../matches/repository/tx'
import { rowsOf } from '../../venue-truth/repository/tx'
import { SEO_PAGE_RULES, type SeoPageRules } from '../domain/config'
import { isSlug, planSlugChange, slugCandidates } from '../domain/slug'

/*
 * Slug allocation and resolution (ADR 0043). venue_slugs holds every slug any venue ever had
 * (trigger venues_slug_history, migration 0046), so "is this slug free" is one lookup, and a
 * slug never moves to another venue.
 */

/** The unique constraints a slug can hit: the current slug, or a former one of another venue. */
const SLUG_CONSTRAINTS = ['venues_slug_key', 'venue_slugs_pkey'] as const

export class SlugExhaustedError extends Error {
  constructor(readonly base: string) {
    super(`No free slug for base ${base}`)
  }
}

/**
 * Tries the candidates in order and runs `write(slug)` for the first one that is free, each
 * try in its own savepoint. Candidates already in the history (of another venue) are skipped
 * without a try; a concurrent transaction that takes a candidate first makes the write fail
 * with a unique violation, and the next candidate is tried. Returns the slug written.
 */
export async function claimSlug<T>(
  tx: Tx,
  candidates: readonly string[],
  ownerId: string | null,
  write: (sp: Tx, slug: string) => Promise<T>,
): Promise<{ slug: string; result: T }> {
  const valid = candidates.filter((c) => isSlug(c))
  const taken = valid.length
    ? await tx
        .select({ slug: venueSlugs.slug, venueId: venueSlugs.venueId })
        .from(venueSlugs)
        .where(inArray(venueSlugs.slug, valid))
    : []
  const holder = new Map(taken.map((t) => [t.slug, t.venueId]))
  for (const slug of valid) {
    const h = holder.get(slug)
    if (h !== undefined && h !== ownerId) continue
    try {
      const result = await tx.transaction((sp) => write(sp, slug))
      return { slug, result }
    } catch (e) {
      if (SLUG_CONSTRAINTS.some((c) => isUniqueViolation(e, c))) continue
      throw e
    }
  }
  throw new SlugExhaustedError(candidates[0] ?? '')
}

export type SlugSync = { slug: string; previousSlug: string | null }

/**
 * Gives a venue the slug of its current name when the rename rules allow (planSlugChange).
 * Runs in the recompute's writer transaction, which already holds the venue's row lock.
 */
export async function syncVenueSlug(
  tx: Tx,
  venueId: string,
  naming: { name: string; nameSource: 'observed' | 'generated'; previousNameSource: string },
  now: Date,
  rules: SeoPageRules = SEO_PAGE_RULES,
): Promise<SlugSync> {
  const [row] = rowsOf<{ slug: string; since: Date | string | null }>(
    await tx.execute(sql`
      select v.slug, s.created_at as since
      from venues v left join venue_slugs s on s.slug = v.slug
      where v.id = ${venueId}`),
  )
  if (!row) throw new Error(`syncVenueSlug: venue ${venueId} missing`)
  const plan = planSlugChange(
    {
      currentSlug: row.slug,
      currentSince: row.since ? new Date(row.since) : now,
      previousNameSource: naming.previousNameSource === 'generated' ? 'generated' : 'observed',
      name: naming.name,
      nameSource: naming.nameSource,
      now,
    },
    rules,
  )
  if (!plan.change) return { slug: row.slug, previousSlug: null }
  const { slug } = await claimSlug(tx, slugCandidates(plan.base, venueId), venueId, (sp, s) =>
    sp.update(venues).set({ slug: s }).where(eq(venues.id, venueId)),
  )
  return slug === row.slug ? { slug, previousSlug: null } : { slug, previousSlug: row.slug }
}

export type SlugResolution =
  | { kind: 'current'; venueId: string; slug: string }
  | { kind: 'redirect'; venueId: string; slug: string; reason: 'renamed' | 'merged' }
  | { kind: 'not_found' }

/** Hops through merged_into_id; merges re-point chains, so more than one is already rare. */
const MAX_MERGE_HOPS = 8

/**
 * What a requested slug means: the venue's current slug (a page), a former slug or a merged
 * venue (a redirect to the live venue's current slug), or nothing. Works for any role that
 * reads venues and venue_slugs (scm_app for public pages).
 */
export async function resolveVenueSlug(tx: Tx, slug: string): Promise<SlugResolution> {
  if (!isSlug(slug)) return { kind: 'not_found' }
  const chain = rowsOf<{ id: string; slug: string; merged_into_id: string | null; depth: number }>(
    await tx.execute(sql`
      with recursive chain as (
        select v.id, v.slug, v.merged_into_id, 0 as depth
        from venue_slugs s join venues v on v.id = s.venue_id
        where s.slug = ${slug}
        union all
        select v.id, v.slug, v.merged_into_id, c.depth + 1
        from chain c join venues v on v.id = c.merged_into_id
        where c.depth < ${MAX_MERGE_HOPS}
      )
      select id, slug, merged_into_id, depth from chain order by depth desc limit 1`),
  )
  const end = chain[0]
  if (!end || end.merged_into_id !== null) return { kind: 'not_found' }
  const depth = Number(end.depth)
  if (depth > 0) return { kind: 'redirect', venueId: end.id, slug: end.slug, reason: 'merged' }
  if (end.slug !== slug)
    return { kind: 'redirect', venueId: end.id, slug: end.slug, reason: 'renamed' }
  return { kind: 'current', venueId: end.id, slug: end.slug }
}
