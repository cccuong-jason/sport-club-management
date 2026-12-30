import type { Database } from '../../db/client'
import { PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { autoConfirmRosters, findDueRosters } from './rosters'
import { drainPlayerStatsQueue, refreshPercentiles } from './stats'
import { revealStrengths } from './strengths'
import { withPlayerStats } from './tx'

export type PlayerStatsRefreshResult = {
  rostersAutoConfirmed: number
  matchesApplied: number
  matchesNotEligible: number
  players: number
  attributes: number | null
  percentilesChanged: number
  /** Choices of strengths taken into the numbers, and those of people who had not played. */
  strengthsRevealed: number
  strengthsDropped: number
}

/**
 * The `player_stats_refresh` job (ADR 0039): confirms rosters whose auto-confirmation is due,
 * drains the stats queue, refreshes percentiles (activity windows move with time), and takes the
 * day's batch of strengths into the numbers (ADR 0076).
 * Idempotent; returns counters only.
 */
export async function runPlayerStatsRefresh(
  db: Database,
  now: Date = new Date(),
  opts: { maxBatches?: number; batch?: number; rules?: PlayerCardRules } = {},
): Promise<PlayerStatsRefreshResult> {
  const rules = opts.rules ?? PLAYER_CARD_RULES
  let rostersAutoConfirmed = 0
  for (const item of await findDueRosters(db, now, undefined, rules)) {
    rostersAutoConfirmed += await autoConfirmRosters(db, item, now, rules)
  }
  const out: PlayerStatsRefreshResult = {
    rostersAutoConfirmed,
    matchesApplied: 0,
    matchesNotEligible: 0,
    players: 0,
    attributes: null,
    percentilesChanged: 0,
    strengthsRevealed: 0,
    strengthsDropped: 0,
  }
  for (let i = 0; i < (opts.maxBatches ?? 20); i++) {
    const r = await drainPlayerStatsQueue(db, { now, limit: opts.batch ?? 200, rules })
    out.matchesApplied += r.matchesApplied
    out.matchesNotEligible += r.matchesNotEligible
    out.players += r.players
    if (r.attributes !== null) out.attributes = r.attributes
    out.percentilesChanged += r.percentilesChanged
    if (r.matchesApplied + r.matchesNotEligible + r.players === 0 && r.attributes === null) break
  }
  out.percentilesChanged += await withPlayerStats(db, (tx) => refreshPercentiles(tx, now, rules))
  // After the queue: who has played often enough is known by then.
  const s = await withPlayerStats(db, (tx) => revealStrengths(tx, now, rules))
  out.strengthsRevealed = s.revealed
  out.strengthsDropped = s.dropped
  return out
}
