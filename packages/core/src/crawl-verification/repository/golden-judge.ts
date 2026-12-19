import { sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { canonicalJson } from '../../venue-truth/domain'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  scoreGoldenJudgement,
  type GoldenJudgeScore,
  type GoldenVenue,
  type LlmJudgeConfig,
} from '../domain'
import {
  runLlmJudge,
  type JudgeModel,
  type JudgePacing,
  type JudgeRunResult,
  type SnapshotTextSource,
} from './judge'

/*
 * The LLM judge against the hand-labelled golden set (ADR 0045, section 5). The set holds
 * observations and labels, not snapshot texts, so each golden venue is found in the live
 * database by its sources' references (the same OSM object, the same directory page), and the
 * judge reads that venue's stored snapshots. Nothing is recorded for the venue: the run is a
 * dry run (runLlmJudge `dryRun`), its answers are scored against the labels. The answer cache
 * is shared with the real judge, so a second evaluation (or the next real run) costs no call.
 */

/** Fields whose golden values are placeholders: the live value is mapped back by source. */
const PLACEHOLDER_FIELDS = new Set(['phone', 'zalo'])

export type GoldenMatch = {
  /** The live venue holding most of the golden venue's sources (merges followed). */
  venueId: string
  golden: GoldenVenue[]
  matchedObservations: number
}

type LiveObs = {
  venueId: string
  mergedIntoId: string | null
  source: string
  sourceRef: string
  field: string
  factKey: string
  value: unknown
}

const refKey = (source: string, sourceRef: string) => `${source}\u0000${sourceRef}`

/**
 * Finds the golden venues in the live database. Returns one entry per live venue (two golden
 * venues merged since into one are judged once, against both sets of labels), in the golden
 * set's order, the keys not found, and a translation of live placeholder-field values.
 */
export async function matchGoldenVenues(
  db: Database,
  actor: VenueActor,
  golden: readonly GoldenVenue[],
): Promise<{
  matches: GoldenMatch[]
  notFound: string[]
  translate: (field: string, value: unknown) => unknown
}> {
  const refs = new Map<string, { source: string; sourceRef: string }>()
  for (const g of golden) {
    for (const o of g.observations) refs.set(refKey(o.source, o.sourceRef), o)
  }
  const pairs = [...refs.values()]
  const live: LiveObs[] = pairs.length
    ? await withVenueWriter(db, actor, async (tx) =>
        rowsOf<LiveObs>(
          await tx.execute(sql`
            select o.venue_id as "venueId", v.merged_into_id as "mergedIntoId",
                   o.source, o.source_ref as "sourceRef", o.field, o.fact_key as "factKey",
                   o.value
            from observations o
            join venues v on v.id = o.venue_id
            where o.source <> 'llm_assessment'
              and (o.source, o.source_ref) in (${sql.join(
                pairs.map((p) => sql`(${p.source}, ${p.sourceRef})`),
                sql`, `,
              )})`),
        ),
      )
    : []
  // Merges are followed to the live venue (merged_into_id names the canonical one).
  const canonical = (o: LiveObs) => o.mergedIntoId ?? o.venueId
  const byRef = new Map<string, LiveObs[]>()
  for (const o of live) {
    const k = refKey(o.source, o.sourceRef)
    byRef.set(k, [...(byRef.get(k) ?? []), o])
  }

  const placeholders = new Map<string, unknown>()
  const order: string[] = []
  const byVenue = new Map<string, GoldenMatch>()
  const notFound: string[] = []
  for (const g of golden) {
    const votes = new Map<string, number>()
    for (const o of g.observations) {
      const seen = new Set<string>()
      for (const l of byRef.get(refKey(o.source, o.sourceRef)) ?? []) {
        if (l.field !== o.field || l.factKey !== o.factKey || seen.has(canonical(l))) continue
        seen.add(canonical(l))
        votes.set(canonical(l), (votes.get(canonical(l)) ?? 0) + 1)
        if (PLACEHOLDER_FIELDS.has(o.field)) {
          placeholders.set(`${o.field}\u0000${canonicalJson(l.value)}`, o.value)
        }
      }
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]
    if (!best) {
      notFound.push(g.key)
      continue
    }
    const m = byVenue.get(best[0])
    if (m) {
      m.golden.push(g)
      m.matchedObservations += best[1]
    } else {
      byVenue.set(best[0], { venueId: best[0], golden: [g], matchedObservations: best[1] })
      order.push(best[0])
    }
  }
  return {
    matches: order.map((id) => byVenue.get(id)!),
    notFound,
    translate: (field, value) =>
      PLACEHOLDER_FIELDS.has(field)
        ? (placeholders.get(`${field}\u0000${canonicalJson(value)}`) ?? value)
        : value,
  }
}

export type GoldenJudgeReport = {
  goldenVenues: number
  /** Golden venues found in the database, and the live venues they map to. */
  found: number
  liveVenues: number
  notFound: string[]
  /** Live venues sent to the judge (at most `limit`). */
  evaluated: number
  run: JudgeRunResult
  /** Per field, and `total`. */
  byField: Record<string, GoldenJudgeScore>
}

/**
 * Runs the judge over the golden venues found in the database (golden order, at most `limit`
 * live venues) without recording anything for them, and scores its answers. The pacing,
 * daily budget and rate-limit stop of a normal run apply.
 */
export async function evaluateJudgeOnGolden(
  db: Database,
  actor: VenueActor,
  deps: { model: JudgeModel | null; snapshots: SnapshotTextSource },
  opts: {
    golden: readonly GoldenVenue[]
    limit: number
    config?: LlmJudgeConfig
    pacing?: JudgePacing
    now?: () => Date
    signal?: AbortSignal
    trigger?: string
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
    elapsed?: () => number
  },
): Promise<GoldenJudgeReport> {
  const { matches, notFound, translate } = await matchGoldenVenues(db, actor, opts.golden)
  const picked = matches.slice(0, opts.limit)
  const byVenue = new Map(picked.map((m) => [m.venueId, m]))
  const byField: Record<string, GoldenJudgeScore> = {}
  const run = await runLlmJudge(db, actor, deps, {
    now: opts.now,
    config: opts.config,
    pacing: opts.pacing,
    signal: opts.signal,
    sleep: opts.sleep,
    elapsed: opts.elapsed,
    trigger: opts.trigger ?? 'golden',
    venueIds: picked.map((m) => m.venueId),
    dryRun: true,
    onJudged: ({ venueId, request, validation }) => {
      const m = byVenue.get(venueId)
      if (!m) return
      // Two golden venues merged since: one venue with both sets of labels.
      const venue: GoldenVenue = {
        ...m.golden[0]!,
        labels: m.golden.flatMap((g) => g.labels),
      }
      const fieldOf = new Map(request.questions.map((q) => [q.id, q.field]))
      scoreGoldenJudgement(
        venue,
        {
          accepted: validation.accepted,
          rejected: validation.rejected,
          missingFields: validation.missing.map((id) => fieldOf.get(id) ?? 'unknown'),
        },
        byField,
        translate,
      )
    },
  })
  return {
    goldenVenues: opts.golden.length,
    found: opts.golden.length - notFound.length,
    liveVenues: matches.length,
    notFound,
    evaluated: picked.length,
    run,
    byField,
  }
}
