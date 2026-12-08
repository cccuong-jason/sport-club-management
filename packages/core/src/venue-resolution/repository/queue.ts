import type {
  VenueMatchDecision,
  VenueMatchFeatures,
  VenueMatchKeepSeparateInput,
  VenueMatchListQuery,
  VenueMatchMergeInput,
  VenueMatchPair,
  VenueMatchPairList,
  VenueSplitResult,
} from '@scm/contract'
import { and, asc, desc, eq, inArray, lt, or } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { DomainError } from '../../domain/context'
import { venueMatchLabels, venueMatchPairs } from '../../db/venue-resolution-schema'
import { venues } from '../../db/venue-schema'
import { iso, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import { loadMatchEntities } from './entities'
import { VenueResolutionError } from './errors'
import { actorName, chooseSurvivor, mergeInTx, splitVenueMerge, toMergeEvent } from './merges'

/*
 * The operator review queue (ADR 0037): list scored pairs, merge or keep apart; every
 * decision is also a label (venue_match_labels) with a snapshot of both venues as the
 * matcher saw them.
 */

type PairRow = typeof venueMatchPairs.$inferSelect

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function encodeCursor(score: number, id: string) {
  return Buffer.from(JSON.stringify([score, id])).toString('base64url')
}

function decodeCursor(cursor: string): { score: number; id: string } {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === 'number' &&
      Number.isFinite(v[0]) &&
      typeof v[1] === 'string' &&
      UUID.test(v[1])
    ) {
      return { score: v[0], id: v[1] }
    }
  } catch {
    // fall through
  }
  throw new DomainError('validation_failed', 'Invalid cursor')
}

async function toPairs(tx: Tx, rows: readonly PairRow[]): Promise<VenueMatchPair[]> {
  const ids = [...new Set(rows.flatMap((r) => [r.venueAId, r.venueBId]))]
  const vs = ids.length
    ? await tx
        .select({
          id: venues.id,
          slug: venues.slug,
          name: venues.displayName,
          mergedIntoId: venues.mergedIntoId,
        })
        .from(venues)
        .where(inArray(venues.id, ids))
    : []
  const byId = new Map(vs.map((v) => [v.id, v]))
  const side = (id: string) => {
    const v = byId.get(id)!
    return { venueId: v.id, slug: v.slug, name: v.name, mergedIntoVenueId: v.mergedIntoId }
  }
  return rows.map((r) => ({
    id: r.id,
    venueA: side(r.venueAId),
    venueB: side(r.venueBId),
    score: r.score,
    probability: r.probability,
    band: r.band as VenueMatchPair['band'],
    status: r.status as VenueMatchPair['status'],
    features: r.features as VenueMatchFeatures,
    contributions: r.contributions,
    vetoes: r.vetoes,
    matcherVersion: r.matcherVersion,
    decidedBy: r.decidedBy,
    decidedAt: iso(r.decidedAt),
    createdAt: iso(r.createdAt)!,
    updatedAt: iso(r.updatedAt)!,
  }))
}

/** One page of pairs of a status and band, best score first (keyset on score, id). */
export async function listVenueMatches(
  db: Database,
  actor: VenueActor,
  q: VenueMatchListQuery,
): Promise<VenueMatchPairList> {
  const after = q.cursor ? decodeCursor(q.cursor) : null
  return withVenueWriter(db, actor, async (tx) => {
    const rows = await tx
      .select()
      .from(venueMatchPairs)
      .where(
        and(
          eq(venueMatchPairs.status, q.status),
          eq(venueMatchPairs.band, q.band),
          after
            ? or(
                lt(venueMatchPairs.score, after.score),
                and(eq(venueMatchPairs.score, after.score), lt(venueMatchPairs.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(venueMatchPairs.score), desc(venueMatchPairs.id))
      .limit(q.limit + 1)
    const page = rows.slice(0, q.limit)
    const last = page.at(-1)
    return {
      items: await toPairs(tx, page),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.score, last.id) : null,
    }
  })
}

async function lockPair(tx: Tx, pairId: string): Promise<PairRow> {
  if (!UUID.test(pairId)) throw new DomainError('not_found', 'Venue match not found')
  const [pair] = await tx
    .select()
    .from(venueMatchPairs)
    .where(eq(venueMatchPairs.id, pairId))
    .for('update')
  if (!pair) throw new DomainError('not_found', 'Venue match not found')
  if (pair.status === 'merged' || pair.status === 'kept_separate') {
    throw new VenueResolutionError('venue_match_decided')
  }
  return pair
}

async function label(
  tx: Tx,
  pair: PairRow,
  input: {
    label: 'same' | 'different'
    source: 'operator_merge' | 'operator_keep_separate'
    actor: VenueActor
    mergeEventId: string | null
    entities: Awaited<ReturnType<typeof loadMatchEntities>>
    note: string | null
    now: Date
  },
) {
  await tx.insert(venueMatchLabels).values({
    venueAId: pair.venueAId,
    venueBId: pair.venueBId,
    label: input.label,
    source: input.source,
    actor: actorName(input.actor),
    pairId: pair.id,
    mergeEventId: input.mergeEventId,
    matcherVersion: pair.matcherVersion,
    score: pair.score,
    features: pair.features,
    entityA: input.entities.find((e) => e.id === pair.venueAId) ?? { id: pair.venueAId },
    entityB: input.entities.find((e) => e.id === pair.venueBId) ?? { id: pair.venueBId },
    note: input.note,
    createdAt: input.now,
  })
}

/**
 * Operator: the pair is one venue. Merges it (survivor: `intoVenueId`, or the default rule)
 * and stores a `same` label. Both venues must still be live (`venue_match_stale`).
 */
export async function mergeVenueMatch(
  db: Database,
  actor: VenueActor,
  pairId: string,
  input: VenueMatchMergeInput,
  opts: { now?: Date } = {},
): Promise<VenueMatchDecision> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    const pair = await lockPair(tx, pairId)
    if (input.intoVenueId && ![pair.venueAId, pair.venueBId].includes(input.intoVenueId)) {
      throw new VenueResolutionError('venue_match_invalid_survivor')
    }
    const entities = await loadMatchEntities(tx, [pair.venueAId, pair.venueBId])
    const [into, from] = input.intoVenueId
      ? [input.intoVenueId, input.intoVenueId === pair.venueAId ? pair.venueBId : pair.venueAId]
      : await chooseSurvivor(tx, pair.venueAId, pair.venueBId)
    const event = await mergeInTx(tx, {
      fromVenueId: from,
      intoVenueId: into,
      pairId: pair.id,
      reason: 'operator',
      actor,
      note: input.note ?? null,
      score: pair.score,
      matcherVersion: pair.matcherVersion,
      now,
    })
    const [updated] = await tx
      .update(venueMatchPairs)
      .set({ status: 'merged', decidedBy: actorName(actor), decidedAt: now, updatedAt: now })
      .where(eq(venueMatchPairs.id, pair.id))
      .returning()
    await label(tx, pair, {
      label: 'same',
      source: 'operator_merge',
      actor,
      mergeEventId: event.id,
      entities,
      note: input.note ?? null,
      now,
    })
    const [view] = await toPairs(tx, [updated!])
    return { pair: view!, event: toMergeEvent(event) }
  })
}

/** Operator: the pair is two venues. Never merged automatically again; a `different` label. */
export async function keepVenueMatchSeparate(
  db: Database,
  actor: VenueActor,
  pairId: string,
  input: VenueMatchKeepSeparateInput,
  opts: { now?: Date } = {},
): Promise<VenueMatchDecision> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    const pair = await lockPair(tx, pairId)
    const entities = await loadMatchEntities(tx, [pair.venueAId, pair.venueBId])
    const [updated] = await tx
      .update(venueMatchPairs)
      .set({ status: 'kept_separate', decidedBy: actorName(actor), decidedAt: now, updatedAt: now })
      .where(eq(venueMatchPairs.id, pair.id))
      .returning()
    await label(tx, pair, {
      label: 'different',
      source: 'operator_keep_separate',
      actor,
      mergeEventId: null,
      entities,
      note: input.note ?? null,
      now,
    })
    const [view] = await toPairs(tx, [updated!])
    return { pair: view!, event: null }
  })
}

/** Operator: undo a merge (see splitVenueMerge); answers with the pair and the split event. */
export async function splitVenueMergeDecision(
  db: Database,
  actor: VenueActor,
  eventId: string,
  input: { note?: string },
  opts: { now?: Date } = {},
): Promise<VenueSplitResult> {
  if (!UUID.test(eventId)) throw new VenueResolutionError('venue_merge_not_found')
  const { event, pairId } = await splitVenueMerge(db, actor, eventId, {
    note: input.note ?? null,
    now: opts.now,
  })
  const pair = pairId
    ? await withVenueWriter(db, actor, async (tx) => {
        const rows = await tx.select().from(venueMatchPairs).where(eq(venueMatchPairs.id, pairId))
        return (await toPairs(tx, rows))[0] ?? null
      })
    : null
  return { pair, event: toMergeEvent(event) }
}

/** Labels for recalibration, oldest first (an export script turns them into eval pairs). */
export async function listVenueMatchLabels(db: Database, actor: VenueActor) {
  return withVenueWriter(db, actor, (tx) =>
    tx
      .select()
      .from(venueMatchLabels)
      .orderBy(asc(venueMatchLabels.createdAt), asc(venueMatchLabels.id)),
  )
}
