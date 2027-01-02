import { fold, type AreaFound } from './area-outline'

/*
 * Finding a ward, commune or province by what somebody types (ADR 0095): accents and case aside, by its name today or
 * by a former one: the districts of before July 2025 are what people still say. Pure.
 */

export type Searchable = {
  area: Omit<AreaFound, 'former'>
  /** As it is said, with and without its kind. */
  names: readonly string[]
  former: readonly string[]
}
type Entry = { area: Searchable['area']; names: string[]; former: { name: string; key: string }[] }

export const indexAreas = (all: readonly Searchable[]): Entry[] =>
  all.map(({ area, names, former }) => ({
    area,
    names: names.map(fold),
    former: former.map((name) => ({ name, key: fold(name) })),
  }))

/** 0: the whole name, 1: its beginning, 2: the beginning of a word in it; null: not at all. */
function rank(name: string, q: string): number | null {
  if (name === q) return 0
  const at = name.startsWith(q) ? 0 : name.indexOf(` ${q}`)
  // A number is whole: "Quan 1" is no beginning of "Quan 10".
  if (at < 0 || /^\d\d/.test(name.slice(at + q.length - (at ? 0 : 1)))) return null
  return at ? 2 : 1
}

/** What somebody is likely to mean: areas with games (codes), and the province they look at. */
export type Likely = { games: ReadonlySet<string>; province: string | null }

/**
 * Areas with games first, then those of the province looked at, then the others; in each the closest names first, and a name
 * of today before the same former one.
 */
export function findAreas(
  index: readonly Entry[],
  text: string,
  limit: number,
  likely?: Likely,
): AreaFound[] {
  const q = fold(text).replace(/\s+/g, ' ')
  if (!q) return []
  const group = (a: Entry['area']) =>
    likely?.games.has(a.code) ? 0 : likely && a.provinceId === likely.province ? 1 : 2
  const found: { at: number; group: number; area: AreaFound }[] = []
  for (const { area, names, former } of index) {
    const now = Math.min(...names.map((n) => rank(n, q) ?? Infinity))
    let [at, was]: [number, string | null] = [now, null]
    for (const f of former) {
      const r = rank(f.key, q)
      if (r !== null && r + 0.5 < at) [at, was] = [r + 0.5, f.name]
    }
    if (at < Infinity) found.push({ at, group: group(area), area: { ...area, former: was } })
  }
  return found
    .sort(
      (a, b) =>
        a.group - b.group ||
        a.at - b.at ||
        Number(b.area.kind === 'province') - Number(a.area.kind === 'province') ||
        (a.area.code < b.area.code ? -1 : 1),
    )
    .slice(0, limit)
    .map((f) => f.area)
}
