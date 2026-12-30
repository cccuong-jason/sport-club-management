/* The shape of a player's skills (ADR 0070): pure, one corner for each skill that has a score. */

/** Fewer than this make no shape. */
export const SHAPE_MIN = 3

export type Skill<A extends string = string> = { attribute: A; value: number }

/** Which side of its corner a name stands on. */
export type Side = 'above' | 'below' | 'beside'

export type Corner<A extends string = string> = Skill<A> & {
  best: boolean
  /** The corner's direction from the middle, each -1..1. */
  x: number
  y: number
  side: Side
}

/** The scores there are, the best first and the others in their own order. */
export function scoredSkills<A extends string>(
  attributes: readonly { attribute: A; value: number | null }[],
): Skill<A>[] {
  const scored = attributes.filter((a): a is Skill<A> => a.value !== null)
  if (scored.length === 0) return []
  const best = scored.reduce((b, a) => (a.value > b.value ? a : b))
  return [best, ...scored.filter((a) => a !== best)].map(({ attribute, value }) => ({
    attribute,
    value,
  }))
}

const round = (n: number) => Math.round(n * 1000) / 1000

/** The best skill's corner is at the top; the others follow clockwise. */
export function cornersOf<A extends string>(skills: readonly Skill<A>[]): Corner<A>[] {
  return skills.map((s, i) => {
    const angle = (i / skills.length) * 2 * Math.PI - Math.PI / 2
    const [x, y] = [round(Math.cos(angle)), round(Math.sin(angle))]
    return { ...s, best: i === 0, x, y, side: i === 0 ? 'above' : y > 0.45 ? 'below' : 'beside' }
  })
}

/** The outline at `share` of each corner's way out: the whole field, or the player's own. */
export const outline = (corners: readonly Corner[], share: (c: Corner) => number) =>
  corners.map((c) => `${round(c.x * share(c) * 100)},${round(c.y * share(c) * 100)}`).join(' ')
