import { venueEvidence, type Database, type VenueActor } from '@scm/core'
import type { OverturePlace, PreparedPlaces } from '@scm/crawler'

/*
 * What a dry run says about Overture's Places before the owner turns the source on (ADR 0073):
 * counts per province and sport, what matched, what was dropped and why, which gaps it would
 * fill, and a random sample for a person to judge. Nothing here writes to a database.
 */

type Counts = Record<string, number>
const bump = (c: Counts, key: string, n = 1) => (c[key] = (c[key] ?? 0) + n)

export type OvertureReport = {
  release: string
  read: PreparedPlaces['read']
  kept: number
  withPhone: number
  withWebsite: number
  withSocialPage: number
  /** Kept places whose address was dropped, by what it held. */
  addressDropped: Counts
  byReason: Counts
  bySport: Counts
  /** Who the kept records come from. */
  byDataset: Counts
  provinces: Record<string, { kept: number; bySport: Counts; outcomes: Counts; dropped: Counts }>
  /**
   * How the matcher answered: created, matched (a venue of another source or an earlier
   * Overture place), ambiguous; held_back by the pipeline's area check before it got there.
   */
  outcomes: Counts
  dropped: Counts
  /** Venues another source knows too, and how many places joined them. */
  shared: number
  sharedPlaces: number
  /** Of those: per field, venues where only Overture states it. */
  fills: Counts
}

export async function overtureReport(
  db: Database,
  actor: VenueActor,
  input: {
    prepared: PreparedPlaces
    areas: ReadonlySet<string>
    /** Overture id -> what ingest answered. */
    outcomes: ReadonlyMap<string, string>
  },
): Promise<OvertureReport> {
  const { prepared, areas, outcomes } = input
  const r: OvertureReport = {
    release: prepared.release,
    read: prepared.read,
    kept: 0,
    withPhone: 0,
    withWebsite: 0,
    withSocialPage: 0,
    addressDropped: {},
    byReason: {},
    bySport: {},
    byDataset: {},
    provinces: {},
    outcomes: {},
    dropped: {},
    shared: 0,
    sharedPlaces: 0,
    fills: {},
  }
  const province = (id: string) =>
    (r.provinces[id] ??= { kept: 0, bySport: {}, outcomes: {}, dropped: {} })
  for (const p of prepared.places) {
    if (!areas.has(p.provinceId)) continue
    const at = province(p.provinceId)
    r.kept++
    at.kept++
    if (p.phones.length) r.withPhone++
    if (p.website) r.withWebsite++
    if (p.socialPage) r.withSocialPage++
    if (p.addressDropped) bump(r.addressDropped, p.addressDropped)
    bump(r.byReason, p.reason)
    for (const s of p.sports) {
      bump(r.bySport, s)
      bump(at.bySport, s)
    }
    for (const d of new Set(p.sources.map((s) => s.dataset))) bump(r.byDataset, d)
    const outcome = outcomes.get(p.id) ?? 'held_back'
    bump(r.outcomes, outcome)
    bump(at.outcomes, outcome)
  }
  for (const [id, reasons] of Object.entries(prepared.dropped)) {
    if (id !== 'none' && !areas.has(id)) continue
    for (const [reason, n] of Object.entries(reasons)) {
      bump(r.dropped, reason, n)
      if (id !== 'none') bump(province(id).dropped, reason, n)
    }
  }
  for await (const v of venueEvidence(db, actor)) {
    const own = v.observations.filter((o) => o.source === 'overture')
    const others = v.observations.filter((o) => o.source !== 'overture')
    if (own.length === 0 || others.length === 0) continue
    r.shared++
    r.sharedPlaces += new Set(own.map((o) => o.sourceRef)).size
    const stated = new Set(others.map((o) => o.field))
    for (const f of new Set(own.map((o) => o.field))) if (!stated.has(f)) bump(r.fills, f)
  }
  return r
}

const list = (c: Counts) =>
  Object.entries(c)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ') || '-'

export function overtureTable(r: OvertureReport): string {
  const lines = [
    `Overture Places ${r.release}: ${r.kept} places kept` +
      ` (${r.withPhone} with a phone, ${r.withWebsite} with a website)`,
    `  read      ${r.read.rows} records, ${(r.read.bytes / 1e6).toFixed(0)} MB`,
    `  sports    ${list(r.bySport)}`,
    `  why kept  ${list(r.byReason)}`,
    `  origin    ${list(r.byDataset)}`,
    `  matcher   ${list(r.outcomes)}`,
    `  dropped   ${list(r.dropped)}`,
    `  addresses dropped for what they held: ${list(r.addressDropped)}`,
    `  fills     ${list(r.fills)} (${r.sharedPlaces} places joined ${r.shared} venues another source knows)`,
  ]
  for (const [id, p] of Object.entries(r.provinces).sort((a, b) => b[1].kept - a[1].kept)) {
    lines.push(`  ${id.padEnd(20)} ${String(p.kept).padStart(4)}  ${list(p.bySport)}`)
    lines.push(`  ${''.padEnd(26)}${list(p.outcomes)}; dropped ${list(p.dropped)}`)
  }
  return lines.join('\n')
}

export const SAMPLE_SEED = 20261231
export const SAMPLE_SIZE = 100

/** Mulberry32: small, seeded, the same on every machine. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `size` places picked at random, the same ones for the same release, rules and seed. */
export function overtureSample(
  places: readonly OverturePlace[],
  size = SAMPLE_SIZE,
  seed = SAMPLE_SEED,
): OverturePlace[] {
  const pool = [...places].sort((a, b) => (a.id < b.id ? -1 : 1))
  const next = random(seed)
  const n = Math.min(size, pool.length)
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(next() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, n)
}

/** Quoted; a cell a spreadsheet would run as a formula gets a leading apostrophe. */
const cell = (v: string | number) => {
  const s = String(v).replace(/[\r\n]+/g, ' ')
  const safe = typeof v === 'string' && /^\s*[=+\-@]/.test(s) ? `'${s}` : s
  return `"${safe.replaceAll('"', '""')}"`
}

/** The sample for a person: no phone numbers, and an empty column for the verdict. */
export function sampleCsv(places: readonly OverturePlace[]): string {
  const rows: (string | number)[][] = [
    [
      'no',
      'verdict (venue / not a venue / unsure)',
      'name',
      'sport',
      'address',
      'lat',
      'lng',
      'map',
      'reason kept',
      'category',
      'confidence',
      'province',
      'overture id',
    ],
  ]
  places.forEach((p, i) =>
    rows.push([
      i + 1,
      '',
      p.name,
      p.sports.join(' + '),
      p.address ?? '',
      p.lat,
      p.lng,
      `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`,
      p.reason,
      p.category ?? '',
      p.confidence,
      p.provinceId,
      p.id,
    ]),
  )
  // The byte order mark tells spreadsheets that the names are UTF-8.
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}
