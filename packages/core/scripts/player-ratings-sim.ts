/*
 * Simulation of the peer-rating aggregation (ADR 0039 section 4) on a synthetic league, for
 * sanity numbers: how close the published values are to the truth, how much a rating ring
 * gains, how long the global aggregation takes. Deterministic (seeded).
 *
 *   pnpm --filter @scm/core exec tsx scripts/player-ratings-sim.ts [players] [matches]
 */
import { PLAYER_ATTRIBUTES, type PlayerAttribute } from '@scm/contract'
import { aggregateAttributes, type RatingRecord } from '../src/player-card/domain/aggregate'
import { PLAYER_CARD_RULES } from '../src/player-card/domain/rules'

const PLAYERS = Number(process.argv[2] ?? 1200)
const MATCHES = Number(process.argv[3] ?? 6000)
const CLUBS = Math.round(PLAYERS / 12)
const RING = 6

let seed = 42
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand())
const clamp = (x: number) => Math.min(5, Math.max(1, Math.round(x)))

type Player = { id: string; club: number; truth: Record<PlayerAttribute, number>; matches: number }
const players: Player[] = Array.from({ length: PLAYERS }, (_, i) => ({
  id: `p${String(i).padStart(5, '0')}`,
  club: i % CLUBS,
  truth: Object.fromEntries(
    PLAYER_ATTRIBUTES.map((a) => [a, Math.min(5, Math.max(1, 3 + normal() * 0.8))]),
  ) as Record<PlayerAttribute, number>,
  matches: 0,
}))
const byClub = Array.from({ length: CLUBS }, (_, c) => players.filter((p) => p.club === c))
// The ring: six average players of six different clubs who always rate each other 5.
const ring = new Set(Array.from({ length: RING }, (_, i) => players[i * 13]!.id))

const ratings: RatingRecord[] = []
for (let m = 0; m < MATCHES; m++) {
  const a = Math.floor(rand() * CLUBS)
  let b = Math.floor(rand() * CLUBS)
  if (b === a) b = (b + 1) % CLUBS
  const pick = (c: number) => [...byClub[c]!].sort(() => rand() - 0.5).slice(0, 7)
  const sides = [pick(a), pick(b)]
  const matchId = `m${m}`
  for (const [s, team] of sides.entries()) {
    const opp = sides[1 - s]!
    for (const rater of team) {
      // Opponents first, three of them; a ring member always rates ring members it meets.
      const targets = [...opp].sort(() => rand() - 0.5).slice(0, 3)
      for (const ratee of targets) {
        const colluding = ring.has(rater.id) && ring.has(ratee.id)
        const scores: Partial<Record<PlayerAttribute, number>> = {}
        for (const at of PLAYER_ATTRIBUTES) {
          if (!colluding && rand() < 0.5) continue
          scores[at] = colluding ? 5 : clamp(ratee.truth[at] + normal() * 0.9)
        }
        if (Object.keys(scores).length === 0) scores.pace = clamp(ratee.truth.pace + normal())
        ratings.push({
          matchId,
          raterId: rater.id,
          raterTeam: `c${rater.club}`,
          rateeId: ratee.id,
          relation: 'opponent',
          raterPriorMatches: rater.matches,
          scores,
        })
      }
    }
    for (const p of team) p.matches++
  }
  // Ring members also meet each other in friendlies often: one extra mutual rating per match.
  if (m % 20 === 0) {
    const rs = [...ring]
    for (const x of rs)
      for (const y of rs)
        if (x !== y)
          ratings.push({
            matchId: `f${m}`,
            raterId: x,
            raterTeam: `c${players.find((p) => p.id === x)!.club}`,
            rateeId: y,
            relation: 'opponent',
            raterPriorMatches: 10,
            scores: Object.fromEntries(PLAYER_ATTRIBUTES.map((at) => [at, 5])),
          })
  }
}

const t0 = performance.now()
const agg = aggregateAttributes(ratings)
const ms = performance.now() - t0
const naive = aggregateAttributes(ratings, [], {
  ...PLAYER_CARD_RULES.ratings,
  reciprocalMinMatches: 1e9,
  groupMinPartners: 1e9,
  credibilityMin: 1,
  credibilityScale: 1e9,
})

const truthOf = new Map(players.map((p) => [p.id, p]))
let err = 0
let n = 0
let shown = 0
let shownRight = 0
for (const s of agg.stats) {
  const t = truthOf.get(s.userId)!.truth[s.attribute]
  if (!ring.has(s.userId) && s.established) {
    err += Math.abs(s.mean - t)
    n++
  }
  if (s.publicStrength && !ring.has(s.userId)) {
    shown++
    if (t >= 3.5) shownRight++
  }
}
const ringGain = (a: typeof agg) => {
  let g = 0
  let k = 0
  for (const s of a.stats)
    if (ring.has(s.userId)) {
      g += s.mean - truthOf.get(s.userId)!.truth[s.attribute]
      k++
    }
  return g / k
}
const ringStrengths = agg.stats.filter((s) => ring.has(s.userId) && s.publicStrength).length
const ringTrulyStrong = agg.stats.filter(
  (s) => ring.has(s.userId) && s.publicStrength && truthOf.get(s.userId)!.truth[s.attribute] >= 3.5,
).length
const ringStrengthsNaive = naive.stats.filter((s) => ring.has(s.userId) && s.publicStrength).length

console.log(
  JSON.stringify(
    {
      players: PLAYERS,
      clubs: CLUBS,
      matches: MATCHES,
      ratings: ratings.length,
      aggregationMs: Math.round(ms),
      established: agg.stats.filter((s) => s.established).length,
      meanAbsErrorEstablished: Number((err / n).toFixed(3)),
      publicStrengths: shown,
      publicStrengthsTrulyStrong: Number((shownRight / shown).toFixed(3)),
      ringMeanInflation: Number(ringGain(agg).toFixed(3)),
      ringMeanInflationWithoutDefences: Number(ringGain(naive).toFixed(3)),
      ringPublicStrengths: ringStrengths,
      ringPublicStrengthsTrulyStrong: ringTrulyStrong,
      ringPublicStrengthsWithoutDefences: ringStrengthsNaive,
    },
    null,
    2,
  ),
)
