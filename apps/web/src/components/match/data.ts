import type {
  GameAmenity,
  GenderMix,
  MatchPitchType,
  OpenMatchItem,
  PostState,
  VenueStatus,
} from '@scm/contract'
import { courtKindOf } from './Court'

/*
 * What a match card draws (ADR 0051). One shape for the open-game feed, the player's own games
 * and the component gallery, so every variant is fed the same way. A field is null when there is
 * no value for it; the card then leaves that part out.
 *
 * Core has one format today: a team match, club against club (ADR 0052). Games individual
 * players join (fixed sides, open sessions, fill-ins) are proposed in ADR 0053 and not built:
 * their formats and place fields exist here only so the gallery can show the card variants the
 * owner reviews. `fromOpenMatch` (real data) only ever produces team matches with no places.
 */

/** `team_match` is real; the others are the ADR 0053 proposal (gallery fixtures only). */
export const CARD_FORMATS = ['team_match', 'singles', 'doubles', 'open_session', 'fill_in'] as const
export type CardFormat = (typeof CARD_FORMATS)[number]

/** Team-match states come from core; places states belong to the ADR 0053 proposal. */
export type CardSlotState = PostState | 'almost_full' | 'full' | 'waitlist'

export const FIELD_POSITIONS = ['gk', 'df', 'mf', 'fw'] as const
export type FieldPosition = (typeof FIELD_POSITIONS)[number]

export type MatchCardData = {
  id: string
  sport: string
  format: CardFormat
  pitchType: MatchPitchType | null
  hostName: string
  /** The team that took a team match (the player's own games); null while it waits. */
  opponentName: string | null
  /** The posting team's track record; null where the screen has none. */
  host: { matches: number; noShowRate: number | null; lowSample: boolean } | null
  startsAt: Date
  endsAt: Date
  postedAt: Date
  /** The last moment to join or accept (a team match: `acceptBy` from core); null if unknown. */
  closesAt: Date | null
  venue: {
    name: string
    address: string | null
    location: { lat: number; lng: number } | null
    /** Venue truth status when the post links a directory venue. */
    status: VenueStatus | null
  }
  levelMin: number
  levelMax: number
  slotState: CardSlotState
  /** Places (ADR 0053 proposal): null capacity for a team match. */
  capacity: number | null
  slotsFilled: number
  neededPositions: FieldPosition[]
  genderMix: GenderMix | null
  amenities: GameAmenity[]
  /** Null when there is no viewer team to compare with. */
  fits: boolean | null
}

export type MatchCardVariant = 'scoreboard' | 'sides' | 'ticket' | 'lineup'

/**
 * The card follows what the player is looking for, not only the sport: a team waiting for a
 * team (scoreboard), fixed sides (sides), a group without sides (ticket), a team short of
 * players on a pitch with positions (lineup). Court and racket fill-ins have no positions, so
 * they are tickets.
 */
export function variantOf(
  d: Pick<MatchCardData, 'format' | 'sport' | 'pitchType'>,
): MatchCardVariant {
  switch (d.format) {
    case 'team_match':
      return 'scoreboard'
    case 'singles':
    case 'doubles':
      return 'sides'
    case 'open_session':
      return 'ticket'
    case 'fill_in': {
      const court = courtKindOf(d.sport, d.pitchType)
      return court && (court.startsWith('football') || court === 'futsal') ? 'lineup' : 'ticket'
    }
  }
}

/** A team match from the open-game feed. */
export function fromOpenMatch(item: OpenMatchItem, venueStatus: VenueStatus | null): MatchCardData {
  const { post } = item
  return {
    id: post.id,
    sport: post.sport,
    format: post.format,
    pitchType: post.pitchType,
    hostName: post.hostClubName,
    opponentName: null,
    host: item.host.reliability,
    startsAt: new Date(post.startsAt),
    endsAt: new Date(post.endsAt),
    postedAt: new Date(post.postedAt),
    closesAt: new Date(post.acceptBy),
    venue: {
      name: post.venue.name.trim(),
      address: post.venue.address,
      location: post.venue.location,
      status: venueStatus,
    },
    levelMin: post.levelMin,
    levelMax: post.levelMax,
    slotState: post.postState,
    capacity: null,
    slotsFilled: 0,
    neededPositions: [],
    genderMix: post.genderMix,
    amenities: post.amenities,
    fits: item.levelFit ? item.levelFit.declaredBands : null,
  }
}

/** Places still open on a post with capacity. */
export const placesLeft = (d: Pick<MatchCardData, 'capacity' | 'slotsFilled'>) =>
  d.capacity === null ? null : Math.max(0, d.capacity - d.slotsFilled)

/** Reliability as a whole percentage (1 - no-show rate), or null when the sample is too small. */
export function reliabilityPercent(host: MatchCardData['host']): number | null {
  if (!host || host.lowSample || host.noShowRate === null) return null
  return Math.round((1 - host.noShowRate) * 100)
}

/** A post that closes within this reads as closing soon (the same window as the map's pulse). */
export const CLOSING_SOON_MS = 2 * 3_600_000

/** Hours and minutes left before `closesAt`, rounded up to the minute; null once it passed. */
export function timeLeft(closesAt: Date, now: Date): { hours: number; minutes: number } | null {
  const ms = closesAt.getTime() - now.getTime()
  if (ms <= 0) return null
  const total = Math.ceil(ms / 60_000)
  return { hours: Math.floor(total / 60), minutes: total % 60 }
}
