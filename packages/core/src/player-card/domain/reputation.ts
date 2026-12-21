import type { RosterAttendance } from '@scm/contract'
import { z } from 'zod'
import badgesJson from '../../../config/player-badges.json'
import { PLAYER_CARD_RULES } from './rules'

/*
 * Layer 1, verified reputation (ADR 0039 section 2): counters and streaks from confirmed
 * roster entries, and badges from rules in config/player-badges.json. Pure; the projection
 * is this function's output, so a rebuild gives the same numbers.
 */

export type ReputationFact = {
  matchId: string
  startsAt: Date
  attendance: RosterAttendance
  /** The player's check-in, if any (ADR 0024). */
  checkedInAt: Date | null
  /** False for facts without a check-in to judge (games, ADR 0053): left out of punctuality. */
  punctualityApplies?: boolean
}

export type Reputation = {
  matchesPlayed: number
  noShows: number
  lateCancels: number
  fairPlayUpheld: number
  showUpStreak: number
  bestShowUpStreak: number
  punctualStreak: number
  bestPunctualStreak: number
  lastMatchAt: Date | null
}

function byKickoff(a: ReputationFact, b: ReputationFact) {
  const d = a.startsAt.getTime() - b.startsAt.getTime()
  return d !== 0 ? d : a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0
}

/** Current (trailing) and best run of facts that satisfy `ok`, in kick-off order. */
function streaks(facts: readonly ReputationFact[], ok: (f: ReputationFact) => boolean) {
  let current = 0
  let best = 0
  for (const f of facts) {
    current = ok(f) ? current + 1 : 0
    best = Math.max(best, current)
  }
  return { current, best }
}

export function computeReputation(
  facts: readonly ReputationFact[],
  fairPlayUpheld: number,
  graceMinutes: number = PLAYER_CARD_RULES.reputation.punctualGraceMinutes,
): Reputation {
  const ordered = [...facts].sort(byKickoff)
  const count = (a: RosterAttendance) => ordered.filter((f) => f.attendance === a).length
  const showUp = streaks(ordered, (f) => f.attendance === 'played')
  const punctual = streaks(
    ordered.filter((f) => f.punctualityApplies !== false),
    (f) =>
      f.attendance === 'played' &&
      f.checkedInAt !== null &&
      f.checkedInAt.getTime() <= f.startsAt.getTime() + graceMinutes * 60_000,
  )
  const last = ordered.at(-1)
  return {
    matchesPlayed: count('played'),
    noShows: count('no_show'),
    lateCancels: count('late_cancel'),
    fairPlayUpheld,
    showUpStreak: showUp.current,
    bestShowUpStreak: showUp.best,
    punctualStreak: punctual.current,
    bestPunctualStreak: punctual.best,
    lastMatchAt: last ? last.startsAt : null,
  }
}

/** played / (played + no-shows + late cancels); null without any commitment. */
export function showUpRate(r: Pick<Reputation, 'matchesPlayed' | 'noShows' | 'lateCancels'>) {
  const total = r.matchesPlayed + r.noShows + r.lateCancels
  return total === 0 ? null : r.matchesPlayed / total
}

export function isLowSample(
  r: Pick<Reputation, 'matchesPlayed' | 'noShows' | 'lateCancels'>,
  min: number = PLAYER_CARD_RULES.reputation.lowSampleCommitments,
) {
  return r.matchesPlayed + r.noShows + r.lateCancels < min
}

// ---------------------------------------------------------------------------
// Badges

const BadgeRule = z.discriminatedUnion('kind', [
  z.object({ id: z.string(), kind: z.literal('matches_played'), min: z.number().int().min(1) }),
  z.object({
    id: z.string(),
    kind: z.literal('never_missed'),
    minMatches: z.number().int().min(1),
  }),
  z.object({ id: z.string(), kind: z.literal('punctual_streak'), min: z.number().int().min(1) }),
  z.object({ id: z.string(), kind: z.literal('show_up_streak'), min: z.number().int().min(1) }),
  z.object({
    id: z.string(),
    kind: z.literal('fair_play_clean'),
    minMatches: z.number().int().min(1),
  }),
])
export type BadgeRule = z.infer<typeof BadgeRule>

const BadgeConfig = z
  .object({
    badges: z.array(BadgeRule).min(1),
    /** A badge hides the lesser ones it lists (100 matches hides 50 and 10). */
    supersedes: z.record(z.string(), z.array(z.string())).default({}),
  })
  .superRefine((c, ctx) => {
    const ids = c.badges.map((b) => b.id)
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'duplicate id' })
    for (const id of ids)
      if (!/^[a-z][A-Za-z0-9]{1,39}$/.test(id))
        ctx.addIssue({ code: 'custom', message: `badge id ${id} is not a message key` })
    for (const [k, v] of Object.entries(c.supersedes))
      for (const id of [k, ...v])
        if (!ids.includes(id)) ctx.addIssue({ code: 'custom', message: `unknown badge ${id}` })
  })
export type BadgeConfig = z.infer<typeof BadgeConfig>

export function parseBadgeConfig(raw: unknown): BadgeConfig {
  return BadgeConfig.parse(raw)
}

/** The badges of config/player-badges.json, validated once at load. */
export const PLAYER_BADGES: BadgeConfig = parseBadgeConfig(badgesJson)

function earns(rule: BadgeRule, r: Reputation): boolean {
  switch (rule.kind) {
    case 'matches_played':
      return r.matchesPlayed >= rule.min
    case 'never_missed':
      return r.matchesPlayed >= rule.minMatches && r.noShows === 0 && r.lateCancels === 0
    case 'punctual_streak':
      return r.bestPunctualStreak >= rule.min
    case 'show_up_streak':
      return r.bestShowUpStreak >= rule.min
    case 'fair_play_clean':
      return r.matchesPlayed >= rule.minMatches && r.fairPlayUpheld === 0
  }
}

/** Badge ids the reputation earns, in config order, without superseded ones. */
export function earnedBadges(r: Reputation, config: BadgeConfig = PLAYER_BADGES): string[] {
  const earned = config.badges.filter((b) => earns(b, r)).map((b) => b.id)
  const hidden = new Set(earned.flatMap((id) => config.supersedes[id] ?? []))
  return earned.filter((id) => !hidden.has(id))
}
