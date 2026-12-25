import { PEOPLE, type PersonId } from './people'

/*
 * The rule for variety. Who stands on a page comes from the page's or the game's own id, so server
 * and client always draw the same person and a game keeps its people for as long as it exists. The
 * id is all this takes: never a user's id, name or profile, so nobody can read a drawn person as
 * somebody real. Nobody appears twice on a screen, and neighbours never wear one colour.
 */

/** People with a job stand only where that job is meant. */
const ROLES: readonly PersonId[] = ['organiser', 'referee', 'keeper', 'late']
/** The chair has its own acts (push), so its player is asked for by name. */
const ASKED: readonly PersonId[] = [...ROLES, 'guard']
export const PLAYERS = (Object.keys(PEOPLE) as PersonId[]).filter((id) => !ASKED.includes(id))

/** FNV-1a: small, and the same everywhere. */
export function seedOf(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** `count` people for a page, always the same ones; `taken` are on the screen already. */
export function castFor(id: string, count = 1, taken: readonly PersonId[] = []): PersonId[] {
  const left = PLAYERS.filter((p) => !taken.includes(p))
  const out: PersonId[] = []
  let seed = seedOf(id)
  while (out.length < count && left.length > 0) {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 0
    const before = out.at(-1)
    const other = left.filter((p) => !before || PEOPLE[p].kit !== PEOPLE[before].kit)
    const from = other.length > 0 ? other : left
    const next = from[seed % from.length]!
    left.splice(left.indexOf(next), 1)
    out.push(next)
  }
  return out
}
