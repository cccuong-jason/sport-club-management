import type { VenueMatchFeatures } from '@scm/contract'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { venueMatchPairs } from '../../db/venue-resolution-schema'
import { venues } from '../../db/venue-schema'
import { withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  blockPairs,
  DEFAULT_MATCHER_CONFIG,
  pairFeatures,
  prepareEntity,
  scorePair,
  type BlockingStats,
  type MatcherConfig,
  type PairScore,
} from '../domain'
import { loadMatchEntities } from './entities'
import { chooseSurvivor, mergeInTx } from './merges'
import { VenueResolutionError } from './errors'

/*
 * The dedupe job (ADR 0037): blocks every live venue, scores the candidate pairs, keeps the
 * review queue up to date and merges the auto-merge band. Idempotent: a second run over
 * unchanged data writes nothing new.
 */

export type DedupeResult = {
  entities: number
  candidatePairs: number
  autoMerge: number
  review: number
  distinct: number
  /** Pairs written to venue_match_pairs (new or rescored). */
  upserted: number
  /** Open pairs that fell below the review band. */
  superseded: number
  merged: number
  /** Auto-merge pairs left for the next run (cap reached, or a side merged this run). */
  mergeDeferred: number
  /** Pairs an operator decided before (never touched again). */
  decidedSkipped: number
  blocking: Omit<BlockingStats, 'entities' | 'pairs'>
}

type Scored = {
  a: string
  b: string
  features: VenueMatchFeatures
  score: PairScore
}

const UPSERT_CHUNK = 200

export async function runVenueDedupe(
  db: Database,
  actor: VenueActor,
  opts: { now?: Date; config?: MatcherConfig; maxAutoMerges?: number } = {},
): Promise<DedupeResult> {
  const now = opts.now ?? new Date()
  const cfg = opts.config ?? DEFAULT_MATCHER_CONFIG
  const maxAutoMerges = opts.maxAutoMerges ?? 500

  // 1. Score: one read transaction for the snapshot.
  const { scored, stats, decided, openIds } = await withVenueWriter(db, actor, async (tx) => {
    const entities = (await loadMatchEntities(tx)).map(prepareEntity)
    const { pairs, stats } = blockPairs(entities, cfg)
    const existing = await tx
      .select({
        id: venueMatchPairs.id,
        a: venueMatchPairs.venueAId,
        b: venueMatchPairs.venueBId,
        status: venueMatchPairs.status,
      })
      .from(venueMatchPairs)
    // Cannot-links: operator "different" decisions, mapped to today's canonical venues.
    const canon = new Map(
      (
        await tx
          .select({ id: venues.id, into: venues.mergedIntoId })
          .from(venues)
          .where(sql`${venues.mergedIntoId} is not null`)
      ).map((r) => [r.id, r.into!]),
    )
    const root = (id: string) => canon.get(id) ?? id
    const key = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`)
    const cannot = new Set(
      existing.filter((e) => e.status === 'kept_separate').map((e) => key(root(e.a), root(e.b))),
    )
    const decided = new Set(
      existing
        .filter((e) => e.status === 'kept_separate' || e.status === 'merged')
        .map((e) => key(e.a, e.b)),
    )
    const openIds = new Map(
      existing.filter((e) => e.status === 'open').map((e) => [key(e.a, e.b), e.id] as const),
    )
    const scored: Scored[] = pairs.map(({ a, b }) => {
      const features = pairFeatures(a, b)
      const score = scorePair(features, cfg)
      if (cannot.has(key(a.id, b.id)) && score.band === 'auto_merge') {
        score.band = 'review'
        score.vetoes.push('cannot_link')
      }
      return { a: a.id, b: b.id, features, score }
    })
    return { scored, stats, decided, openIds }
  })

  const result: DedupeResult = {
    entities: stats.entities,
    candidatePairs: stats.pairs,
    autoMerge: 0,
    review: 0,
    distinct: 0,
    upserted: 0,
    superseded: 0,
    merged: 0,
    mergeDeferred: 0,
    decidedSkipped: 0,
    blocking: {
      byKind: stats.byKind,
      oversizedPhoneBlocks: stats.oversizedPhoneBlocks,
      oversizedNameBlocks: stats.oversizedNameBlocks,
      farNamePairs: stats.farNamePairs,
    },
  }

  // 2. Queue: upsert review and auto-merge pairs, supersede open pairs that fell out.
  const keep: Scored[] = []
  const drop: string[] = []
  for (const s of scored) {
    result[s.score.band === 'auto_merge' ? 'autoMerge' : s.score.band]++
    const k = `${s.a}|${s.b}`
    if (decided.has(k)) {
      result.decidedSkipped++
      continue
    }
    if (s.score.band === 'distinct') {
      const id = openIds.get(k)
      if (id) drop.push(id)
    } else keep.push(s)
  }
  await withVenueWriter(db, actor, async (tx) => {
    for (let i = 0; i < keep.length; i += UPSERT_CHUNK) {
      const chunk = keep.slice(i, i + UPSERT_CHUNK)
      const rows = await tx
        .insert(venueMatchPairs)
        .values(
          chunk.map((s) => ({
            venueAId: s.a,
            venueBId: s.b,
            score: s.score.score,
            probability: s.score.probability,
            band: s.score.band,
            status: 'open',
            features: s.features,
            contributions: s.score.contributions,
            vetoes: s.score.vetoes,
            matcherVersion: cfg.version,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [venueMatchPairs.venueAId, venueMatchPairs.venueBId],
          set: {
            score: sql`excluded.score`,
            probability: sql`excluded.probability`,
            band: sql`excluded.band`,
            status: sql`'open'`,
            features: sql`excluded.features`,
            contributions: sql`excluded.contributions`,
            vetoes: sql`excluded.vetoes`,
            matcherVersion: sql`excluded.matcher_version`,
            updatedAt: sql`excluded.updated_at`,
          },
          // Decided pairs are final; unchanged open pairs are not rewritten.
          setWhere: sql`${venueMatchPairs.status} in ('open', 'superseded') and (
            ${venueMatchPairs.status} <> 'open' or ${venueMatchPairs.score} <> excluded.score
            or ${venueMatchPairs.band} <> excluded.band or ${venueMatchPairs.matcherVersion} <> excluded.matcher_version)`,
        })
        .returning({ id: venueMatchPairs.id })
      result.upserted += rows.length
    }
    if (drop.length > 0) {
      const rows = await tx
        .update(venueMatchPairs)
        .set({ status: 'superseded', updatedAt: now })
        .where(and(inArray(venueMatchPairs.id, drop), eq(venueMatchPairs.status, 'open')))
        .returning({ id: venueMatchPairs.id })
      result.superseded = rows.length
    }
  })

  // 3. Merge the auto-merge band, best first, one transaction per merge.
  const auto = keep
    .filter((s) => s.score.band === 'auto_merge')
    .sort((x, y) => y.score.score - x.score.score || (x.a + x.b < y.a + y.b ? -1 : 1))
  for (const s of auto) {
    if (result.merged >= maxAutoMerges) {
      result.mergeDeferred++
      continue
    }
    try {
      await withVenueWriter(db, actor, async (tx) => {
        const [pair] = await tx
          .select({ id: venueMatchPairs.id, status: venueMatchPairs.status })
          .from(venueMatchPairs)
          .where(and(eq(venueMatchPairs.venueAId, s.a), eq(venueMatchPairs.venueBId, s.b)))
          .for('update')
        const live = await tx
          .select({ id: venues.id })
          .from(venues)
          .where(and(inArray(venues.id, [s.a, s.b]), isNull(venues.mergedIntoId)))
        if (!pair || pair.status !== 'open' || live.length !== 2) {
          throw new VenueResolutionError('venue_match_stale')
        }
        const [into, from] = await chooseSurvivor(tx, s.a, s.b)
        await mergeInTx(tx, {
          fromVenueId: from,
          intoVenueId: into,
          pairId: pair.id,
          reason: 'auto_merge',
          actor,
          score: s.score.score,
          matcherVersion: cfg.version,
          now,
        })
        await tx
          .update(venueMatchPairs)
          .set({
            status: 'merged',
            decidedBy: `auto:${cfg.version}`,
            decidedAt: now,
            updatedAt: now,
          })
          .where(eq(venueMatchPairs.id, pair.id))
      })
      result.merged++
    } catch (e) {
      // A side was merged earlier in this run: the next run rescores the canonical pair.
      if (e instanceof VenueResolutionError && e.problemCode === 'venue_match_stale') {
        result.mergeDeferred++
        continue
      }
      throw e
    }
  }
  return result
}
