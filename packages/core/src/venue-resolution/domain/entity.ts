import { isPreciseLocation, type LocationValue } from '@scm/contract'
import nameMatchingJson from '../../../config/venue-name-matching.vi.json'
import {
  normalizeVenueName,
  normalizeWebsite,
  simplifyText,
  toE164,
} from '../../venue-truth/domain/normalize'
import { streetKeyOf } from './street'
import { wardKeyOf } from './ward'

/**
 * What the matcher knows about one venue (or one incoming candidate): every name and number
 * any source gave it, its best pin, pitch types, addresses, own websites, and the families of
 * the sources that list it.
 */
export type MatchEntity = {
  id: string
  names: readonly string[]
  /** Phone and Zalo numbers, any format. */
  phones: readonly string[]
  location: Pick<LocationValue, 'lat' | 'lng' | 'accuracyM' | 'method' | 'level'> | null
  pitchTypes: readonly string[]
  addresses: readonly string[]
  websites: readonly string[]
  /** Source families of its references (`directory_site:thegioithethao.vn`...). */
  sourceFamilies: readonly string[]
  /** Pitch counts any source stated (ADR 0048). */
  pitchCounts?: readonly number[]
}

/** A MatchEntity with everything the features need computed once. */
export type PreparedEntity = {
  id: string
  /** Distinct non-empty normalized names. */
  nameKeys: string[]
  /** Every token of every normalized name. */
  nameTokens: Set<string>
  /** Numbers in each normalized name, as sorted strings ("1|2"); one per name key. */
  nameNumbers: string[]
  /** Some name was given but every name is only generic words. */
  genericOnly: boolean
  phones: Set<string>
  location: { lat: number; lng: number; radiusM: number; precise: boolean } | null
  pitchTypes: Set<string>
  wards: Set<string>
  /** House number, street and province of its addresses (ADR 0089). */
  streets: Set<string>
  websites: Set<string>
  /** Website hosts that identify one venue (not platforms like facebook.com). */
  ownDomains: Set<string>
  /** Families of directories that list it (one page per venue). */
  listingFamilies: Set<string>
  /** Every source that lists it; the whole of OpenStreetMap is one. */
  families: Set<string>
  /** Sports its names say ("... Tennis Court 3"). */
  namedSports: Set<string>
  /** Every word of its addresses. */
  addressTokens: Set<string>
  /** Stated pitch counts of 2 or more. */
  pitchCounts: Set<number>
}

/**
 * Hosts that serve many unrelated venues: sharing one of them proves nothing, so only the
 * full page path counts there (normalizeWebsite keeps the path).
 */
const PLATFORM_HOSTS = [
  'facebook.com',
  'fb.com',
  'zalo.me',
  'tiktok.com',
  'instagram.com',
  'youtube.com',
  'google.com',
  'goo.gl',
  'maps.app.goo.gl',
  'business.site',
  'sites.google.com',
  'linktr.ee',
  'bit.ly',
  'thegioithethao.vn',
  'toplist.vn',
  'datsan247.com',
  'alobo.vn',
  'foody.vn',
]

const isPlatform = (host: string) =>
  PLATFORM_HOSTS.some((p) => host === p || host.endsWith(`.${p}`))

/**
 * Reference families that list each venue once: a directory site. (A web page host does not:
 * one site's "top 10" articles mention the same venue again and again.)
 */
const LISTING_FAMILY = /^directory_site:/

/** Distance uncertainty of a pin: its declared accuracy, or 0 for a surveyed pin without one. */
function radiusOf(loc: NonNullable<MatchEntity['location']>): number {
  return loc.accuracyM ?? 0
}

/** Longest phrase first, so "bong ro" is taken out before "san bong" can read as football. */
const SPORT_PHRASES = Object.entries(nameMatchingJson.sportNamePhrases)
  .flatMap(([sport, phrases]) => phrases.map((phrase) => ({ sport, phrase: ` ${phrase} ` })))
  .sort(
    (a, b) =>
      Number(a.sport === 'football') - Number(b.sport === 'football') ||
      b.phrase.length - a.phrase.length,
  )

function sportsNamed(name: string): string[] {
  let s = ` ${simplifyText(name)} `
  const out: string[] = []
  for (const { sport, phrase } of SPORT_PHRASES) {
    if (!s.includes(phrase)) continue
    out.push(sport)
    s = s.replaceAll(phrase, ' ')
  }
  return out
}

export function prepareEntity(e: MatchEntity): PreparedEntity {
  const nameKeys = [...new Set(e.names.map(normalizeVenueName).filter(Boolean))]
  const nameTokens = new Set(nameKeys.flatMap((k) => k.split(' ')))
  const nameNumbers = nameKeys.map((k) => [...new Set(k.match(/\d+/g) ?? [])].sort().join('|'))
  const phones = new Set(e.phones.map((p) => toE164(p)).filter((p): p is string => p !== null))
  const websites = new Set(e.websites.map(normalizeWebsite).filter(Boolean))
  const ownDomains = new Set(
    [...websites].map((w) => w.split('/')[0]!).filter((h) => h.includes('.') && !isPlatform(h)),
  )
  const wards = new Set(e.addresses.map(wardKeyOf).filter((w): w is string => w !== null))
  const streets = new Set(e.addresses.map(streetKeyOf).filter((s): s is string => s !== null))
  return {
    id: e.id,
    nameKeys,
    nameTokens,
    nameNumbers,
    genericOnly: nameKeys.length === 0 && e.names.some((n) => n.trim().length > 0),
    phones,
    location: e.location
      ? {
          lat: e.location.lat,
          lng: e.location.lng,
          radiusM: radiusOf(e.location),
          precise: isPreciseLocation({
            accuracyM: e.location.accuracyM,
            method: e.location.method,
            level: e.location.level,
          }),
        }
      : null,
    pitchTypes: new Set(e.pitchTypes.map(String)),
    wards,
    streets,
    websites,
    ownDomains,
    listingFamilies: new Set(e.sourceFamilies.filter((f) => LISTING_FAMILY.test(f))),
    // Each OpenStreetMap object is a family of its own; here the map is one source.
    families: new Set(e.sourceFamilies.map((f) => f.replace(/^osm:.*/, 'osm'))),
    namedSports: new Set(e.names.flatMap(sportsNamed)),
    addressTokens: new Set(e.addresses.flatMap((a) => simplifyText(a).split(' '))),
    pitchCounts: new Set((e.pitchCounts ?? []).filter((n) => Number.isInteger(n) && n >= 2)),
  }
}
