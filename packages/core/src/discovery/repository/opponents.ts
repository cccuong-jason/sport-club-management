import {
  DISCOVERY_LIMITS,
  MatchPitchType,
  type OpponentQueryParsed,
  type OpponentSuggestion,
  type OpponentSuggestionList,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { withClub, type Database } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DEFAULT_DISCOVERY_CONFIG, type DiscoveryConfig } from '../domain/config'
import { DiscoveryError } from '../domain/errors'
import { levelRange } from '../domain/level'
import { compareSuggestions, evaluateOpponent } from '../domain/opponents'
import { MIN_RADIUS_M, parseLimit } from '../domain/query'
import { reliabilityOf, storedLevelOf, viewerLevel, type ReputationRow } from './open-matches'
import { overdueDays } from '../../matches/repository/reputation'
import { toDate, toNum } from './tx'

type CandidateRow = ReputationRow & {
  club_id: string
  name: string
  area_label: string | null
  pitch_types: string[] | string
  dist: number
  last_active: Date | string | null
  obligations_overdue: number | string | null
  oldest_overdue_at: Date | string | null
}

function textArray(v: string[] | string): string[] {
  if (Array.isArray(v)) return v
  const inner = v.replace(/^\{|\}$/g, '')
  return inner === '' ? [] : inner.split(',')
}

export function planOpponentSearch(q: OpponentQueryParsed) {
  const radiusM = q.radiusM ?? DISCOVERY_LIMITS.opponentDefaultRadiusM
  if (!Number.isFinite(radiusM) || radiusM < MIN_RADIUS_M) {
    throw new DiscoveryError('invalid_location', `radiusM must be at least ${MIN_RADIUS_M}`)
  }
  if (radiusM > DISCOVERY_LIMITS.opponentMaxRadiusM) {
    throw new DiscoveryError(
      'radius_too_large',
      `radiusM must be at most ${DISCOVERY_LIMITS.opponentMaxRadiusM}`,
    )
  }
  return {
    radiusM,
    pitchType: q.pitchType ?? null,
    limit: parseLimit(q.limit, DISCOVERY_LIMITS.opponentMax, DISCOVERY_LIMITS.opponentDefault),
  }
}

/**
 * Opponent suggestions for a club (ADR 0027). Candidates are discoverable clubs within
 * the radius of the club's home location (public clubs only, never itself, never a club
 * blocked either way), optionally playing the pitch type. Each is scored and explained
 * by evaluateOpponent(); ineligible ones (level mismatch, known no-show team, inactive)
 * are dropped. Distances are rounded to 100 m; home coordinates never leave the database.
 */
export async function suggestOpponents(
  db: Database,
  ctx: ClubContext,
  q: OpponentQueryParsed,
  opts: { now?: Date; config?: DiscoveryConfig } = {},
): Promise<OpponentSuggestionList> {
  const now = opts.now ?? new Date()
  const config = opts.config ?? DEFAULT_DISCOVERY_CONFIG
  const plan = planOpponentSearch(q)
  return withClub(db, ctx, async (tx) => {
    const [mine] = rowsOf<{ club_id: string }>(
      await tx.execute(
        sql`select club_id from club_discovery_profiles where club_id = ${ctx.clubId}`,
      ),
    )
    if (!mine) {
      throw new DiscoveryError('discovery_profile_required', 'Set a discovery profile first')
    }
    const me = await viewerLevel(tx, ctx.clubId, now, config)
    const pitch = plan.pitchType
      ? sql`and (cardinality(p.pitch_types) = 0 or p.pitch_types @> array[${plan.pitchType}]::text[])`
      : sql``
    const rows = rowsOf<CandidateRow>(
      await tx.execute(sql`
        with home as (
          select home_location as g from club_discovery_profiles where club_id = ${ctx.clubId}
        )
        select p.club_id, c.name, p.area_label, p.pitch_types,
          ST_Distance(p.home_location, home.g) as dist,
          greatest(r.decayed_at, r.last_rated_at, p.updated_at,
            (select max(m.created_at) from match_posts m
              where m.club_id = p.club_id and m.status = 'open' and m.visibility = 'public')) as last_active,
          r.rating, r.rating_deviation, r.volatility, r.rated_matches, r.last_rated_at,
          r.weight_total, r.weight_no_show, r.weight_late_cancel, r.matches,
          r.obligations_overdue, r.oldest_overdue_at
        from club_discovery_profiles p
          cross join home
          join clubs c on c.id = p.club_id
          left join team_reputations r on r.club_id = p.club_id
        where p.discoverable
          and p.club_id <> ${ctx.clubId}::uuid
          and ST_DWithin(p.home_location, home.g, ${plan.radiusM}::float8)
          and not exists (select 1 from club_blocks b
            where (b.club_id = ${ctx.clubId}::uuid and b.blocked_club_id = p.club_id)
               or (b.club_id = p.club_id and b.blocked_club_id = ${ctx.clubId}::uuid))
          ${pitch}
        order by dist, p.club_id
        limit ${config.opponent.candidatePool}`),
    )
    const scored: (OpponentSuggestion & { clubId: string })[] = []
    for (const r of rows) {
      const level = levelRange(storedLevelOf(r), now, config.levelIntervalK)
      const rel = reliabilityOf(r)
      const lastActive = toDate(r.last_active)
      const distanceM = toNum(r.dist)
      const unpaid = {
        count: r.obligations_overdue === null ? 0 : toNum(r.obligations_overdue),
        oldestOverdueAt: toDate(r.oldest_overdue_at),
      }
      const e = evaluateOpponent(
        {
          distanceM,
          radiusM: plan.radiusM,
          viewer: { rating: me.rating, interval: me.interval },
          candidate: {
            rating: level.rating,
            interval: level.interval,
            provisional: level.provisional,
          },
          reliability: rel,
          lastActiveAt: lastActive,
          unpaid,
        },
        now,
        config.opponent,
      )
      if (!e.eligible) continue
      scored.push({
        clubId: r.club_id,
        club: { id: r.club_id, name: r.name },
        distanceM: Math.round(distanceM / 100) * 100,
        areaLabel: r.area_label,
        pitchTypes: textArray(r.pitch_types).filter(
          (p): p is MatchPitchType => MatchPitchType.safeParse(p).success,
        ),
        level: {
          rating: level.rating,
          deviation: level.deviation,
          bandMin: level.bandMin,
          bandMax: level.bandMax,
          provisional: level.provisional,
        },
        reliability: rel,
        settlement: {
          unpaidObligationsCount: unpaid.count,
          oldestOverdueDays: overdueDays(unpaid.count > 0 ? unpaid.oldestOverdueAt : null, now),
        },
        lastActiveOn: lastActive ? lastActive.toISOString().slice(0, 10) : null,
        score: Math.round(e.score * 10000) / 10000,
        reasons: e.reasons,
      })
    }
    scored.sort(compareSuggestions)
    return {
      items: scored.slice(0, plan.limit).map(({ clubId: _clubId, ...s }) => s),
      viewerLevel: {
        rating: me.rating,
        deviation: me.deviation,
        bandMin: me.bandMin,
        bandMax: me.bandMax,
        provisional: me.provisional,
      },
    }
  })
}
