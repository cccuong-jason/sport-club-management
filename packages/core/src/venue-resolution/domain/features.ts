import type { VenueMatchFeatures } from '@scm/contract'
import { distanceM } from '../../venue-truth/domain/geo'
import { trigramSimilarity } from '../../venue-truth/domain/normalize'
import type { PreparedEntity } from './entity'

const intersects = <T>(a: Set<T>, b: Set<T>) => {
  for (const x of a) if (b.has(x)) return true
  return false
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

/** Best trigram similarity over every pair of names (aliases from different sources). */
function bestNameSimilarity(a: PreparedEntity, b: PreparedEntity): number {
  let best = 0
  for (const x of a.nameKeys)
    for (const y of b.nameKeys) best = Math.max(best, trigramSimilarity(x, y))
  return best
}

/** Every token of one distinctive name appears in a name of the other. */
function nameContained(
  a: PreparedEntity,
  b: PreparedEntity,
  counts: (name: string) => boolean = () => true,
): boolean {
  const within = (k: string, other: PreparedEntity) =>
    counts(k) && k.split(' ').every((t) => other.nameKeys.some((o) => o.split(' ').includes(t)))
  return a.nameKeys.some((k) => within(k, b)) || b.nameKeys.some((k) => within(k, a))
}

/** "41 Phuong Liet" at 41 Phuong Liet names the door, not the venue behind it. */
const beyondAddress = (a: PreparedEntity, b: PreparedEntity) => (name: string) =>
  name.split(' ').some((t) => !a.addressTokens.has(t) && !b.addressTokens.has(t))

const differentSports = (a: PreparedEntity, b: PreparedEntity) =>
  a.namedSports.size > 0 && b.namedSports.size > 0 && !intersects(a.namedSports, b.namedSports)

/**
 * Sibling pitches carry different numbers ("A1"/"A2", "Hoang Long"/"Hoang Long 2"). A conflict
 * needs every name pair to disagree: one source writing "Hoang Long 2" and another "Hoang
 * Long 2" settles it even if a third wrote just "Hoang Long".
 */
function numberConflict(a: PreparedEntity, b: PreparedEntity): boolean {
  if (a.nameNumbers.length === 0 || b.nameNumbers.length === 0) return false
  return !a.nameNumbers.some((x) => b.nameNumbers.includes(x))
}

const PITCH_SIZES = ['5', '7', '11']

/** Disjoint pitch types with a neighbouring size on each side (5 and 7, 7 and 11). */
function pitchAdjacent(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0 || intersects(a, b)) return false
  for (const x of a) {
    const i = PITCH_SIZES.indexOf(x)
    if (i < 0) continue
    if (b.has(PITCH_SIZES[i - 1] ?? '') || b.has(PITCH_SIZES[i + 1] ?? '')) return true
  }
  return false
}

/** Pitch counts: one shared, all at least 2 apart, or neither (ADR 0048). */
function pitchCountMatch(a: Set<number>, b: Set<number>): 'same' | 'different' | 'unknown' {
  if (a.size === 0 || b.size === 0) return 'unknown'
  if (intersects(a, b)) return 'same'
  for (const x of a) for (const y of b) if (Math.abs(x - y) < 2) return 'unknown'
  return 'different'
}

function pitchOverlap(a: Set<string>, b: Set<string>): number | null {
  if (a.size === 0 || b.size === 0) return null
  let shared = 0
  for (const x of a) if (b.has(x)) shared++
  return round(shared / (a.size + b.size - shared), 3)
}

/** The comparison of two venues the score is computed from. Pure, symmetric. */
export function pairFeatures(a: PreparedEntity, b: PreparedEntity): VenueMatchFeatures {
  const d = a.location && b.location ? distanceM(a.location, b.location) : null
  const effective = d === null ? null : Math.max(0, d - a.location!.radiusM - b.location!.radiusM)
  const sharedPhone = intersects(a.phones, b.phones)
  const sharedWebsite = intersects(a.websites, b.websites) || intersects(a.ownDomains, b.ownDomains)
  return {
    distanceM: d === null ? null : round(d, 1),
    effectiveDistanceM: effective === null ? null : round(effective, 1),
    precisePins: Boolean(a.location?.precise && b.location?.precise),
    nameSimilarity: round(bestNameSimilarity(a, b), 3),
    nameContained: nameContained(a, b),
    genericName: a.nameKeys.length === 0 || b.nameKeys.length === 0,
    numberConflict: numberConflict(a, b),
    sharedPhone,
    phonesDiffer: !sharedPhone && a.phones.size > 0 && b.phones.size > 0,
    sharedWebsite,
    websitesDiffer: !sharedWebsite && a.ownDomains.size > 0 && b.ownDomains.size > 0,
    pitchTypeOverlap: pitchOverlap(a.pitchTypes, b.pitchTypes),
    pitchTypesAdjacent: pitchAdjacent(a.pitchTypes, b.pitchTypes),
    ward:
      a.wards.size === 0 || b.wards.size === 0
        ? 'unknown'
        : intersects(a.wards, b.wards)
          ? 'same'
          : 'different',
    sameStreetAddress: intersects(a.streets, b.streets),
    nameContainedDistinct: nameContained(a, b, beyondAddress(a, b)),
    differentSports: differentSports(a, b),
    separateCourts: differentSports(a, b) && intersects(a.families, b.families),
    sameSourceFamily: intersects(a.listingFamilies, b.listingFamilies),
    pitchCount: pitchCountMatch(a.pitchCounts, b.pitchCounts),
  }
}
