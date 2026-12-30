/*
 * Simulation of the strengths numbers (ADR 0074): what a new, a normal and a very active player see,
 * and what a ring of friends who only choose each other gets. Deterministic (seeded).
 *
 *   pnpm --filter @scm/core exec tsx scripts/player-strengths-sim.ts
 */
import { SPORT_SKILLS, type SportSkill } from '@scm/contract'
import { PLAYER_CARD_RULES } from '../src/player-card/domain/rules'
import { countPeople, sportStrengths } from '../src/player-card/domain/strengths'

const SPORT = 'football'
const SKILLS = SPORT_SKILLS[SPORT]
const PEOPLE = 1000
const GROUPS = 100
/** Others in one game, how many of them come from the player's usual group, how often one chooses. */
const OTHERS = 9
const FROM_GROUP = 0.6
const CHOOSES = 0.4

let seed = 42
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const any = (n: number) => Math.floor(rand() * n)
const skill = (own: readonly SportSkill[]) => (rand() < 0.65 ? own[any(2)]! : SKILLS[any(6)]!)

type Pick = { raterId: string; skills: SportSkill[] }
const KINDS = [
  { name: 'new (4 games)', games: 4 },
  { name: 'normal (25 games)', games: 25 },
  { name: 'very active (100 games)', games: 100 },
]

function season(me: number, games: number): Pick[] {
  const own = [SKILLS[any(6)]!, SKILLS[any(6)]!]
  const picks: Pick[] = []
  for (let g = 0; g < games; g++)
    for (let k = 0; k < OTHERS; k++) {
      const other =
        rand() < FROM_GROUP ? (me % GROUPS) + GROUPS * any(PEOPLE / GROUPS) : any(PEOPLE)
      // Three people out of nine, by those who choose at all.
      if (other === me || rand() > (CHOOSES * PLAYER_CARD_RULES.strengths.maxPeople) / OTHERS)
        continue
      const first = skill(own)
      const second = skill(own)
      picks.push({
        raterId: String(other),
        skills: first === second || rand() < 0.3 ? [first] : [first, second],
      })
    }
  return picks
}

const at = (xs: number[], p: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]
const rows: Record<string, string | number | undefined>[] = []
const numbersOf = (picks: Pick[]) => {
  const { raters, counts } = countPeople(picks)
  return { raters, view: sportStrengths(SPORT, raters, counts) }
}

for (const kind of KINDS) {
  const all = Array.from({ length: 300 }, (_, i) => numbersOf(season(i, kind.games)))
  const shown = all.flatMap((a) => (a.view ? [a.view] : []))
  const big = shown.map((s) => s.score)
  rows.push({
    who: kind.name,
    'numbers shown': `${Math.round((shown.length / all.length) * 100)}%`,
    'different people': at(
      all.map((a) => a.raters),
      0.5,
    ),
    'big number (p10 / median / p90)': `${at(big, 0.1)} / ${at(big, 0.5)} / ${at(big, 0.9)}`,
    'best skill (median)': at(
      shown.map((s) => Math.max(...s.skills.map((k) => k.score))),
      0.5,
    ),
  })
}
for (const size of [4, 6, 12]) {
  // Thirty games of their own, everybody always chooses the same two strengths for everybody.
  const picks = Array.from({ length: 30 }, () =>
    Array.from({ length: size - 1 }, (_, i) => ({
      raterId: String(i),
      skills: [SKILLS[0], SKILLS[1]] as SportSkill[],
    })),
  ).flat()
  const { raters, view } = numbersOf(picks)
  rows.push({
    who: `ring of ${size} friends`,
    'numbers shown': '100%',
    'different people': raters,
    'big number (p10 / median / p90)': view!.score,
    'best skill (median)': Math.max(...view!.skills.map((s) => s.score)),
  })
}
console.table(rows)
