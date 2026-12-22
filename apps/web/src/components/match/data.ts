import type {
  GamePosition,
  GamePublic,
  MatchPitchType,
  OpenMatchItem,
  PlaceState,
  PostState,
  VenueStatus,
} from '@scm/contract'

/*
 * What a match card draws (ADR 0051, card v5). One shape for games individual players join
 * (ADR 0053, `fromGame`), match posts between clubs (ADR 0052, `fromOpenMatch`) and the gallery.
 * A field is null when core has no value for it; the card then leaves that part out.
 */

export const CARD_FORMATS = ['team_match', 'singles', 'doubles', 'open_session', 'fill_in'] as const
export type CardFormat = (typeof CARD_FORMATS)[number]

export type CardSlotState = PostState | GamePublic['slotState']

/** How far the host can be relied on, as one plain answer; never a score or stars. */
export type HostTrust =
  { kind: 'neverCancelled' } | { kind: 'onTime'; percent: number } | { kind: 'new' }

export type MatchCardData = {
  id: string
  sport: string
  format: CardFormat
  /** Pitch size (match posts); a game of individual players has none in core. */
  pitchType: MatchPitchType | null
  /** The posting club, or the person who organises the game. */
  hostName: string
  /** The host's own words about the game, shown as its title when there are any. */
  note: string | null
  hostTrust: HostTrust | null
  startsAt: Date
  endsAt: Date
  /** The last moment to join or accept; null if unknown. */
  closesAt: Date | null
  venue: {
    name: string
    address: string | null
    /** The district of the directory venue; until core has it, the card shows the address. */
    district: string | null
    location: { lat: number; lng: number } | null
    /** Venue truth status when the post links a directory venue. */
    status: VenueStatus | null
  }
  levelMin: number
  levelMax: number
  slotState: CardSlotState
  /** Places; null for a match between clubs. */
  capacity: number | null
  slotsFilled: number
  /** Positions a fill-in still asks for; the player picks one when joining. */
  openPositions: GamePosition[]
  /** Whether the level fits the viewer (a game) or their team (a match); null if unknown. */
  fits: boolean | null
  /** The viewer's own place in the game, if any. */
  myPlace: PlaceState | null
  /** Money is never on the card: the confirm step says it before the viewer commits. */
  terms:
    | { kind: 'game'; pricePerPerson: number; joinMode: 'instant' | 'request' }
    | { kind: 'match'; shareToken: string; pitchShare: number | null; deposit: number }
}

export const isTeamMatch = (d: Pick<MatchCardData, 'format'>) => d.format === 'team_match'

/** The posting club's match record as one answer (ADR 0023: under the sample it is new). */
export function trustOfClub(host: OpenMatchItem['host']['reliability']): HostTrust {
  return host.lowSample || host.noShowRate === null
    ? { kind: 'new' }
    : { kind: 'onTime', percent: Math.round((1 - host.noShowRate) * 100) }
}

/** A match post from the open-match feed. */
export function fromOpenMatch(item: OpenMatchItem, venueStatus: VenueStatus | null): MatchCardData {
  const { post } = item
  return {
    id: post.id,
    sport: post.sport,
    format: 'team_match',
    pitchType: post.pitchType,
    hostName: post.hostClubName,
    note: null,
    hostTrust: trustOfClub(item.host.reliability),
    startsAt: new Date(post.startsAt),
    endsAt: new Date(post.endsAt),
    closesAt: new Date(post.acceptBy),
    venue: {
      name: post.venue.name.trim(),
      address: post.venue.address,
      district: null,
      location: post.venue.location,
      status: venueStatus,
    },
    levelMin: post.levelMin,
    levelMax: post.levelMax,
    slotState: post.postState,
    capacity: null,
    slotsFilled: 0,
    openPositions: [],
    fits: item.levelFit ? item.levelFit.declaredBands : null,
    myPlace: null,
    terms: {
      kind: 'match',
      shareToken: post.shareToken,
      pitchShare: post.feeShares?.guest ?? null,
      deposit: post.depositAmount,
    },
  }
}

/** A player's level, when it is settled enough to compare with a game. */
export type ViewerLevel = { band: number; sports: readonly string[] }

/** Whether a game's level holds the player's; null without a settled level in that sport. */
export function fitsPlayer(
  game: Pick<GamePublic, 'sport' | 'levelMin' | 'levelMax'>,
  level: ViewerLevel | null,
): boolean | null {
  if (!level || !level.sports.includes(game.sport)) return null
  return level.band >= game.levelMin && level.band <= game.levelMax
}

/** A game individual players join. */
export function fromGame(
  game: GamePublic,
  opts: {
    venueStatus?: VenueStatus | null
    level?: ViewerLevel | null
    myPlace?: PlaceState | null
  } = {},
): MatchCardData {
  return {
    id: game.id,
    sport: game.sport,
    format: game.format,
    pitchType: null,
    hostName: game.club?.name ?? game.organiserName,
    note: game.note?.trim() || null,
    // Core has no record of how reliable an organiser is yet (CORE-B): the line stays out.
    hostTrust: null,
    startsAt: new Date(game.startsAt),
    endsAt: new Date(game.endsAt),
    // Joining stays open until kick-off (or the organiser locks the line-up).
    closesAt: new Date(game.startsAt),
    venue: {
      name: game.venue.name.trim(),
      address: game.venue.address,
      district: null,
      location: game.venue.location,
      status: opts.venueStatus ?? null,
    },
    levelMin: game.levelMin,
    levelMax: game.levelMax,
    slotState: game.slotState,
    capacity: game.capacity,
    slotsFilled: game.taken,
    openPositions: (game.positions ?? [])
      .filter((p) => p.taken < p.capacity)
      .map((p) => p.position),
    fits: fitsPlayer(game, opts.level ?? null),
    myPlace: opts.myPlace ?? null,
    terms: { kind: 'game', pricePerPerson: game.pricePerPerson, joinMode: game.joinMode },
  }
}

/** Places still open on a game. */
export const placesLeft = (d: Pick<MatchCardData, 'capacity' | 'slotsFilled'>) =>
  d.capacity === null ? null : Math.max(0, d.capacity - d.slotsFilled)

/** A post that closes within this says how long is left. */
export const CLOSING_SOON_MS = 3 * 3_600_000

/** Hours and minutes left before `closesAt`, rounded up to the minute; null once it passed. */
export function timeLeft(closesAt: Date, now: Date): { hours: number; minutes: number } | null {
  const ms = closesAt.getTime() - now.getTime()
  if (ms <= 0) return null
  const total = Math.ceil(ms / 60_000)
  return { hours: Math.floor(total / 60), minutes: total % 60 }
}
