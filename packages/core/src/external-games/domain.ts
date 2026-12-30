import type { ExternalGame, ExternalGameVenueMatch, VenueSummary } from '@scm/contract'
import vocabulary from '../../config/external-games.vi.json'
import {
  normalizeVenueName,
  simplifyText,
  trigramSimilarity,
} from '../venue-truth/domain/normalize'

/*
 * Games listed on other sites (ADR 0074): the label we show instead of the host's title, and
 * which of our venues a game is at. Pure. The venue matcher of ADR 0037 is not used: it never
 * matches on a name without a pin or a phone, and we take neither from another site's game.
 */

/**
 * English label for logs and operators, from sport and area only. The title of the listing is
 * never read: it often holds the host's name.
 */
export function externalGameLabel(g: Pick<ExternalGame, 'sport' | 'area'>): string {
  const sport = g.sport.replace('_', ' ')
  const place = g.area.district ?? g.area.ward ?? g.area.province
  return `${sport[0]!.toUpperCase()}${sport.slice(1)}${place ? `, ${place}` : ''}`
}

/** A venue of ours, as the public venue list gives it. */
export type KnownVenue = Pick<VenueSummary, 'slug' | 'name' | 'district' | 'sports'>

export type VenueMatchResult =
  | { outcome: 'matched'; match: ExternalGameVenueMatch }
  /** Two venues fit about equally well: a guess would send players to the wrong place. */
  | { outcome: 'ambiguous' }
  | { outcome: 'none' }

/** Below this a pair is not a match. */
export const MIN_VENUE_CONFIDENCE = 0.6
/** The best venue must lead the second one by this much. */
const MIN_LEAD = 0.1
/** One name holds every word of the other ("Green" and "Green Riverside"). */
const CONTAINED = 0.75
/** A name alone, with no area on one side: an exact name still passes, a similar one does not. */
const AREA_UNKNOWN = 0.7

/** Known for other sports only: maybe an incomplete list, maybe a namesake next door. */
const SPORT_UNLISTED = 0.8

const words = (list: readonly string[]) =>
  new RegExp(`\\b(?:${[...list].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g')
const SPORT_WORDS = words(vocabulary.sportPhrases)
const UNIT_WORDS = words(vocabulary.unitWords)

const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim()

const nameKey = (name: string) =>
  squeeze(normalizeVenueName(squeeze(simplifyText(name).replace(SPORT_WORDS, ' '))))

/** "Quan Go Vap" and "Go Vap" are one key; "Quan 7" and "Phuong 7" stay two. */
function areaKey(name: string): string {
  const full = squeeze(simplifyText(name))
  const bare = squeeze(full.replace(UNIT_WORDS, ' '))
  return /^\d*$/.test(bare) ? full : bare
}

const numbers = (key: string) => (key.match(/\d+/g) ?? []).sort().join('|')

function nameScore(a: string, b: string): number {
  // "Riverside" and "Riverside 2" are likely two venues.
  if (!a || !b || numbers(a) !== numbers(b)) return 0
  const [x, y] = [a.split(' '), b.split(' ')]
  const contained = x.every((t) => y.includes(t)) || y.every((t) => x.includes(t))
  return Math.max(trigramSimilarity(a, b), contained ? CONTAINED : 0)
}

function areaFactor(game: ExternalGame['area'], district: string | null): number {
  const ours = district ? areaKey(district) : ''
  // The province is no key: it is true of every venue in the city.
  const theirs = [game.district, game.ward].flatMap((n) => (n ? [areaKey(n)] : []))
  if (!ours || theirs.length === 0) return AREA_UNKNOWN
  return theirs.includes(ours) ? 1 : 0
}

const sportFactor = (sport: ExternalGame['sport'], known: KnownVenue['sports']) =>
  known.length === 0 || known.includes(sport) ? 1 : SPORT_UNLISTED

/**
 * Finds the venue of a game by name and area. `venues` should be the venues of the game's
 * province: a district name can repeat elsewhere.
 */
export function matchGameVenue(
  game: Pick<ExternalGame, 'venueName' | 'area' | 'sport'>,
  venues: readonly KnownVenue[],
): VenueMatchResult {
  const key = game.venueName ? nameKey(game.venueName) : ''
  if (!key) return { outcome: 'none' } // no name, or only generic words
  const scored = venues
    .map((v) => ({
      slug: v.slug,
      confidence:
        nameScore(key, nameKey(v.name)) *
        areaFactor(game.area, v.district) *
        sportFactor(game.sport, v.sports),
    }))
    .filter((s) => s.confidence >= MIN_VENUE_CONFIDENCE)
    .sort((a, b) => b.confidence - a.confidence || a.slug.localeCompare(b.slug))
  const [best, second] = scored
  if (!best) return { outcome: 'none' }
  if (second && best.confidence - second.confidence < MIN_LEAD) return { outcome: 'ambiguous' }
  return {
    outcome: 'matched',
    match: { slug: best.slug, confidence: Math.round(best.confidence * 100) / 100 },
  }
}
