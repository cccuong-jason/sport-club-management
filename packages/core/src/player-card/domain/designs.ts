import { CARD_DESIGNS, type CardDesign, type CardDesignProgress } from '@scm/contract'
import { HOUR_MS } from './rules'

/*
 * Card designs (ADR 0074), pure: earned by playing, counted from the same confirmed facts as the
 * reputation. Fixed rules, the same for everybody: nothing random and nothing for sale.
 */

export type DesignFacts = {
  /** Kick-offs of the games and matches the player really played. */
  playedAt: readonly Date[]
  /** Different wards they played in. */
  wards: number
}

export const DESIGN_NEEDS: Record<CardDesign, number> = {
  home_ground: 0,
  floodlights: 10,
  afternoon_sun: 10,
  rainy_season: 10,
  around_town: 10,
  hundred: 100,
}

const EVENING_HOUR = 18
/** May to November. */
const RAIN = { from: 5, to: 11 }

const inVietnam = (at: Date) => {
  const d = new Date(at.getTime() + 7 * HOUR_MS)
  return { hour: d.getUTCHours(), month: d.getUTCMonth() + 1 }
}

export function countDesigns(facts: DesignFacts): Record<CardDesign, number> {
  const local = facts.playedAt.map(inVietnam)
  const evening = local.filter((d) => d.hour >= EVENING_HOUR).length
  return {
    home_ground: 0,
    floodlights: evening,
    afternoon_sun: local.length - evening,
    rainy_season: local.filter((d) => d.month >= RAIN.from && d.month <= RAIN.to).length,
    around_town: facts.wards,
    hundred: local.length,
  }
}

/** The designs earned with these counts, and those earned before: what was earned stays earned. */
export function earnedDesigns(
  counts: Partial<Record<CardDesign, number>>,
  before: readonly string[] = [],
): CardDesign[] {
  return CARD_DESIGNS.filter((d) => (counts[d] ?? 0) >= DESIGN_NEEDS[d] || before.includes(d))
}

export function designProgress(
  counts: Partial<Record<CardDesign, number>>,
  earned: readonly string[],
): CardDesignProgress[] {
  return CARD_DESIGNS.map((id) => {
    const need = DESIGN_NEEDS[id]
    const done = need === 0 || earned.includes(id)
    return { id, earned: done, have: done ? need : Math.min(counts[id] ?? 0, need), need }
  })
}
