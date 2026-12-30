import { SPORT_SKILLS, type CardSport, type SportSkill, type SportStrengths } from '@scm/contract'
import { DAY_MS, HOUR_MS, PLAYER_CARD_RULES, type PlayerCardRules } from './rules'

/*
 * Strengths (ADR 0076), pure: how many different people it takes to reach which number, and which
 * choices may be counted now without telling whose they are.
 */

type Rules = PlayerCardRules['strengths']

/** How many different people chose each skill. */
export type SkillCounts = Partial<Record<SportSkill, number>>

/**
 * 50 with nobody, towards 99 with more and more people: `half` people are half the way. One person
 * counts once, however often they choose. It only ever grows with the count.
 */
export function skillScore(people: number, rules: Rules = PLAYER_CARD_RULES.strengths): number {
  const n = Math.max(0, people)
  return Math.min(99, Math.round(50 + 49 * (n / (n + rules.half))))
}

/** The numbers of one sport, or null while fewer than `minRaters` different people chose anything. */
export function sportStrengths(
  sport: CardSport,
  raters: number,
  counts: SkillCounts,
  rules: Rules = PLAYER_CARD_RULES.strengths,
): SportStrengths | null {
  if (raters < rules.minRaters) return null
  const skills = SPORT_SKILLS[sport].map((id) => {
    const n = counts[id] ?? 0
    return { id, score: skillScore(n, rules), chosen: n > 0 }
  })
  const best = skills
    .map((s) => s.score)
    .sort((a, b) => b - a)
    .slice(0, rules.bigFrom)
  return { sport, score: Math.round(best.reduce((a, b) => a + b, 0) / best.length), skills }
}

/** Vietnam is UTC+7 all year. */
const VN_MS = 7 * HOUR_MS

/** The last batch hour (Vietnam time) at or before `now`. Only windows closed by then are counted. */
export function lastBatchAt(now: Date, rules: Rules = PLAYER_CARD_RULES.strengths): Date {
  const shift = VN_MS - rules.batchHour * HOUR_MS
  return new Date(Math.floor((now.getTime() + shift) / DAY_MS) * DAY_MS - shift)
}

export type WaitingPick = { id: string; rateeId: string; sport: string; raterId: string }

/**
 * Which waiting choices are counted in this batch: those about one person in one sport, all at once
 * and only when they come from at least `minRaters` different people. Fewer keep waiting, because a
 * number that moved after one person's choice would tell whose it was.
 */
export function picksToReveal<T extends WaitingPick>(
  waiting: readonly T[],
  rules: Rules = PLAYER_CARD_RULES.strengths,
): T[] {
  const groups = new Map<string, T[]>()
  for (const p of waiting) {
    const key = `${p.rateeId}|${p.sport}`
    const list = groups.get(key)
    if (list) list.push(p)
    else groups.set(key, [p])
  }
  return [...groups.values()]
    .filter((g) => new Set(g.map((p) => p.raterId)).size >= rules.minRaters)
    .flat()
}

/** Different people for each skill, and in all, of choices already revealed about one person. */
export function countPeople(picks: readonly { raterId: string; skills: readonly string[] }[]): {
  raters: number
  counts: SkillCounts
} {
  const bySkill = new Map<string, Set<string>>()
  for (const p of picks)
    for (const s of p.skills) {
      const people = bySkill.get(s) ?? new Set<string>()
      people.add(p.raterId)
      bySkill.set(s, people)
    }
  return {
    raters: new Set(picks.map((p) => p.raterId)).size,
    counts: Object.fromEntries([...bySkill].map(([s, people]) => [s, people.size])) as SkillCounts,
  }
}

export function addCounts(a: SkillCounts, b: SkillCounts): SkillCounts {
  const out: SkillCounts = { ...a }
  for (const [s, n] of Object.entries(b) as [SportSkill, number][]) out[s] = (out[s] ?? 0) + n
  return out
}
