import { createHash } from 'node:crypto'
import type { FactTrust } from '@scm/contract'
import { canonicalJson } from '../../venue-truth/domain/normalize'

/*
 * What a venue page shows, as one hash (ADR 0043). A change of the hash is a change of the
 * page: it moves the sitemap lastmod and triggers revalidation. Confidence numbers are left
 * out on purpose (they decay every day); the trust status and the day of the last
 * verification stand in for them. Pins are rounded to about a metre.
 */

export type DigestFact = {
  field: string
  key: string
  value: unknown
  trust: FactTrust
  lastVerifiedAt: Date | string | null
}

export type VenuePageDigestInput = {
  slug: string
  name: string
  nameSource: string
  nameLabel: unknown
  status: string
  location: { lat: number; lng: number } | null
  /** Displayed facts only (the payload's facts). */
  facts: readonly DigestFact[]
  sources: readonly { source: string; count: number }[]
  alternativeNames: readonly string[]
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const day = (d: Date | string | null) =>
  d === null ? null : new Date(d).toISOString().slice(0, 10)
const round = (n: number) => Math.round(n * 1e5) / 1e5
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** The page digest: independent of fact and source order. */
export function venuePageDigest(i: VenuePageDigestInput): string {
  const facts = i.facts
    .map((f) => ({
      f: f.field,
      k: f.key,
      v: f.value,
      t: f.trust,
      d: day(f.lastVerifiedAt),
    }))
    .sort((a, b) => cmp(a.f, b.f) || cmp(a.k, b.k))
  const sources = [...i.sources]
    .map((s) => ({ s: s.source, n: s.count }))
    .sort((a, b) => cmp(a.s, b.s))
  return sha256(
    canonicalJson({
      v: 1,
      slug: i.slug,
      name: i.name,
      nameSource: i.nameSource,
      nameLabel: i.nameLabel ?? null,
      status: i.status,
      loc: i.location ? [round(i.location.lat), round(i.location.lng)] : null,
      facts,
      sources,
      alt: [...i.alternativeNames],
    }),
  )
}

/** What placement reads: the address and pin facts. A change makes the venue due for placement. */
export function placementInputDigest(address: unknown, location: unknown): string {
  return sha256(canonicalJson({ v: 1, address: address ?? null, location: location ?? null }))
}

/** An area's digest: its numbers and its venues' page digests (sorted by venue id). */
export function areaDigest(i: {
  numbers: Record<string, number | string | null>
  venues: readonly { id: string; digest: string }[]
}): string {
  const venues = [...i.venues].sort((a, b) => cmp(a.id, b.id)).map((v) => `${v.id}:${v.digest}`)
  return sha256(canonicalJson({ v: 1, n: i.numbers, venues }))
}
