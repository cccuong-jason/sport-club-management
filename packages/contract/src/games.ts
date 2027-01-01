import { z } from 'zod'
import { AreaCode } from './areas'
import { District, Id, MoneyVnd } from './common'
import { DISCOVERY_LIMITS, LevelRange, OpenMatchItem } from './discovery'
import { HostReliability } from './host-reliability'
import { BankAccount } from './match-parties'
import {
  GAME_AMENITIES,
  GameAmenity,
  GameFormat,
  GenderMix,
  GeoPoint,
  LevelBand,
  MatchVenue,
  MatchVisibility,
  SportId,
} from './matches'
import { LatLng, VenueStatus } from './venues'

/*
 * Games individual players join (ADR 0053): an organiser (a user, optionally on behalf of a
 * club) opens places; players take them, leave them and wait for them. Not a match post: no
 * guest club, no deposit, no Art. 328 penalty. Each player pays the organiser directly (VietQR
 * to the organiser's own account); the platform never holds money (ADR 0022).
 */

/** The formats a game takes (match posts keep `team_match`). */
export const GAME_PLAYER_FORMATS = ['singles', 'doubles', 'open_session', 'fill_in'] as const
export const GamePlayerFormat = z.enum(GAME_PLAYER_FORMATS)
export type GamePlayerFormat = z.infer<typeof GamePlayerFormat>

/** open: taking places; locked: the organiser closed the lineup; played; cancelled. */
export const GameStatus = z.enum(['open', 'locked', 'played', 'cancelled'])
export type GameStatus = z.infer<typeof GameStatus>

/** instant: a free place is yours at once (owner default); request: the organiser accepts. */
export const GameJoinMode = z.enum(['instant', 'request'])
export type GameJoinMode = z.infer<typeof GameJoinMode>

/** Outfield positions a fill-in asks for (football and futsal). */
export const GAME_POSITIONS = ['gk', 'df', 'mf', 'fw'] as const
export const GamePosition = z.enum(GAME_POSITIONS)
export type GamePosition = z.infer<typeof GamePosition>

/**
 * Where a player's place stands.
 * - requested: waits for the organiser (request mode).
 * - confirmed: holds a place.
 * - waitlisted: in line for a place.
 * - offered: moved up from the waitlist, holds the place until the confirm deadline.
 * - left: the player left (`late` when after the leave cut-off).
 * - removed / declined: the organiser removed the player / turned the request down.
 * - lapsed: did not confirm a move-up in time; the place passed on.
 * - no_show: confirmed, did not come (marked by the organiser after kick-off).
 */
export const PLACE_STATES = [
  'requested',
  'confirmed',
  'waitlisted',
  'offered',
  'left',
  'removed',
  'declined',
  'lapsed',
  'no_show',
] as const
export const PlaceState = z.enum(PLACE_STATES)
export type PlaceState = z.infer<typeof PlaceState>

/** States that hold or wait for a place: at most one per player and game. */
export const LIVE_PLACE_STATES = ['requested', 'confirmed', 'waitlisted', 'offered'] as const
export type LivePlaceState = (typeof LIVE_PLACE_STATES)[number]
export const isLivePlaceState = (s: string): s is LivePlaceState =>
  (LIVE_PLACE_STATES as readonly string[]).includes(s)

/**
 * What a card shows about places: open, almost full (a quarter or less left), full, full with
 * a waitlist, locked (or played) and cancelled. Derived, never stored.
 */
export const GameSlotState = z.enum([
  'open',
  'almost_full',
  'full',
  'waitlist',
  'locked',
  'cancelled',
])
export type GameSlotState = z.infer<typeof GameSlotState>

/** Input limits; the confirm windows and other rules live in core `GAME_RULES`. */
export const GAME_LIMITS = {
  capacityMin: 2,
  capacityMax: 40,
  /** At most this many positions on a fill-in, each asked for at most `positionMax` times. */
  positionsMax: GAME_POSITIONS.length,
  positionMax: 11,
  leaveCutoffMaxHours: 72,
  leaveCutoffDefaultHours: 24,
  maxDurationHours: 6,
  /** A game opens at most this far ahead. */
  maxDaysAhead: 60,
  pricePerPersonMax: 5_000_000,
  /** Places per side of a fixed-sides format. */
  sideSize: { singles: 1, doubles: 2 } as const,
} as const

/** Stable codes for every refusal of a game operation (problem+json `code`). */
export const GameProblemCode = z.enum([
  /** The game is locked, played or cancelled: no new places. */
  'game_not_open',
  /** Past kick-off: joining, leaving and confirming are over. */
  'game_started',
  /** Before kick-off: a no-show cannot be marked yet. */
  'game_not_started',
  /** Played or cancelled: nothing changes any more. */
  'game_finished',
  /** The player already holds or waits for a place. */
  'already_in_game',
  /** The player holds no place to leave. */
  'not_in_game',
  /** Confirming without a move-up offer. */
  'no_offer',
  /** The move-up offer passed its confirm deadline. */
  'offer_expired',
  /** Only the organiser may do this. */
  'not_organiser',
  /** Accept / decline a place that is not a request. */
  'place_not_requested',
  /** Remove a place that is no longer live. */
  'place_not_live',
  /** Paid marks and no-shows apply to confirmed places only. */
  'place_not_confirmed',
  /** A fill-in with positions needs one when joining. */
  'position_required',
  /** A position the game does not ask for, or a position on a game without positions. */
  'position_not_in_game',
  /** A side the game does not have, or a side on a game without sides. */
  'side_not_in_game',
  /** Capacity below the places already taken. */
  'capacity_below_taken',
  /** A priced game needs the organiser's receiving account. */
  'payment_account_required',
  /** The sport is unknown or inactive. */
  'sport_not_supported',
  /** The sport does not take this format. */
  'format_not_supported',
  /** A SePay webhook whose key does not match. */
  'webhook_unauthorized',
])
export type GameProblemCode = z.infer<typeof GameProblemCode>

// ---------------------------------------------------------------------------
// Inputs

const Instant = z.iso.datetime({ offset: true })

export const GamePositionNeed = z.object({
  position: GamePosition,
  count: z.number().int().min(1).max(GAME_LIMITS.positionMax),
})
export type GamePositionNeed = z.infer<typeof GamePositionNeed>

const VenueFields = {
  /** Venue from the venue directory, when known. */
  venueId: Id.nullish(),
  venueName: z.string().trim().min(2).max(120),
  venueAddress: z.string().trim().max(200).nullish(),
  venueLocation: GeoPoint.nullish(),
}

export const GameInput = z
  .object({
    /** Post on behalf of this club (its admins only); omit for a game of your own. */
    clubId: Id.nullish(),
    sport: SportId,
    format: GamePlayerFormat,
    ...VenueFields,
    startsAt: Instant,
    endsAt: Instant,
    levelMin: LevelBand.default(1),
    levelMax: LevelBand.default(5),
    genderMix: GenderMix.nullish(),
    amenities: z
      .array(GameAmenity)
      .max(GAME_AMENITIES.length)
      .default([])
      .refine((a) => new Set(a).size === a.length, 'Amenities must be unique'),
    /** Places in total (both sides for singles and doubles). */
    capacity: z.number().int().min(GAME_LIMITS.capacityMin).max(GAME_LIMITS.capacityMax),
    /** Fill-in only: the positions asked for; their counts add up to capacity. */
    positions: z.array(GamePositionNeed).min(1).max(GAME_LIMITS.positionsMax).nullish(),
    /** What each player pays the organiser (integer VND); 0 for a free game. */
    pricePerPerson: MoneyVnd.max(GAME_LIMITS.pricePerPersonMax).default(0),
    joinMode: GameJoinMode.default('instant'),
    /** Leaving within this many hours of kick-off is a late leave (counts on reliability). */
    leaveCutoffHours: z
      .number()
      .int()
      .min(0)
      .max(GAME_LIMITS.leaveCutoffMaxHours)
      .default(GAME_LIMITS.leaveCutoffDefaultHours),
    /** public: listed in the open-game feed; unlisted: reachable through the share link. */
    visibility: MatchVisibility.default('public'),
    /** The organiser takes a place too (a confirmed place, no payment owed to themselves). */
    organiserPlays: z.boolean().default(false),
    note: z.string().trim().max(500).nullish(),
  })
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })
  .refine(
    (v) => Date.parse(v.endsAt) - Date.parse(v.startsAt) <= GAME_LIMITS.maxDurationHours * 3600_000,
    { message: `A game lasts at most ${GAME_LIMITS.maxDurationHours} hours`, path: ['endsAt'] },
  )
  .refine((v) => v.levelMin <= v.levelMax, {
    message: 'levelMin must not exceed levelMax',
    path: ['levelMax'],
  })
  .refine((v) => v.positions == null || v.format === 'fill_in', {
    message: 'Only a fill-in asks for positions',
    path: ['positions'],
  })
  .refine(
    (v) =>
      v.positions == null ||
      new Set(v.positions.map((p) => p.position)).size === v.positions.length,
    { message: 'Each position once', path: ['positions'] },
  )
  .refine(
    (v) => v.positions == null || v.positions.reduce((n, p) => n + p.count, 0) === v.capacity,
    { message: 'Position counts must add up to capacity', path: ['positions'] },
  )
  .refine(
    (v) =>
      (v.format !== 'singles' && v.format !== 'doubles') ||
      v.capacity === GAME_LIMITS.sideSize[v.format] * 2,
    { message: 'Singles take 2 places, doubles 4', path: ['capacity'] },
  )
export type GameInput = z.input<typeof GameInput>
export type GameInputParsed = z.output<typeof GameInput>

/** What an organiser may change after opening a game; every field optional. */
export const GameUpdateInput = z
  .object({
    ...VenueFields,
    venueName: VenueFields.venueName.optional(),
    startsAt: Instant.optional(),
    endsAt: Instant.optional(),
    /** Not on a game with positions or sides (their counts fix it). */
    capacity: z.number().int().min(GAME_LIMITS.capacityMin).max(GAME_LIMITS.capacityMax).optional(),
    joinMode: GameJoinMode.optional(),
    leaveCutoffHours: z.number().int().min(0).max(GAME_LIMITS.leaveCutoffMaxHours).optional(),
    levelMin: LevelBand.optional(),
    levelMax: LevelBand.optional(),
    note: z.string().trim().max(500).nullish(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Nothing to change',
  })
export type GameUpdateInput = z.input<typeof GameUpdateInput>

export const JoinGameInput = z.object({
  /** Fill-in with positions: the position the player takes. */
  position: GamePosition.nullish(),
  /** Fixed sides: 1 or 2; omitted, the side with more room is chosen. */
  side: z.number().int().min(1).max(2).nullish(),
  /** An unlisted game is joined through its share link. */
  shareToken: z.string().min(16).max(64).nullish(),
})
export type JoinGameInput = z.input<typeof JoinGameInput>

export const SetPlacePaidInput = z.object({ paid: z.boolean() })
export type SetPlacePaidInput = z.infer<typeof SetPlacePaidInput>

export const CancelGameInput = z.object({ note: z.string().trim().max(300).nullish() })
export type CancelGameInput = z.input<typeof CancelGameInput>

// ---------------------------------------------------------------------------
// Outputs

const TimestampOut = z.iso.datetime({ offset: true })

export const GamePositionView = z.object({
  position: GamePosition,
  capacity: z.number().int().positive(),
  /** Confirmed places and places held by a move-up offer. */
  taken: z.number().int().nonnegative(),
})

export const GameSideView = z.object({
  side: z.number().int().min(1).max(2),
  capacity: z.number().int().positive(),
  taken: z.number().int().nonnegative(),
})

/** What anyone who may see the game sees. No people, no bank details. */
export const GamePublic = z.object({
  id: Id,
  status: GameStatus,
  slotState: GameSlotState,
  /** In an anonymous answer the given name only (ADR 0053); empty when the host deleted their account. */
  organiserName: z.string(),
  /** Whether the organiser keeps the games they open (ADR 0057). */
  hostReliability: HostReliability,
  /** The club the game is posted for, if any. */
  club: z.object({ id: Id, name: z.string() }).nullable(),
  sport: SportId,
  format: GamePlayerFormat,
  venue: MatchVenue,
  startsAt: TimestampOut,
  endsAt: TimestampOut,
  levelMin: LevelBand,
  levelMax: LevelBand,
  genderMix: GenderMix.nullable(),
  amenities: z.array(GameAmenity),
  capacity: z.number().int().positive(),
  /** Confirmed places plus places held by a move-up offer. */
  taken: z.number().int().nonnegative(),
  placesLeft: z.number().int().nonnegative(),
  waitlisted: z.number().int().nonnegative(),
  /** Fill-in positions, or null. */
  positions: z.array(GamePositionView).nullable(),
  /** Sides of singles and doubles, or null. */
  sides: z.array(GameSideView).nullable(),
  pricePerPerson: MoneyVnd,
  joinMode: GameJoinMode,
  leaveCutoffHours: z.number().int().nonnegative(),
  /** Leaving after this instant is a late leave. */
  leaveFreeUntil: TimestampOut,
  visibility: MatchVisibility,
  /** Null in an anonymous answer when it holds a way to contact somebody (ADR 0053). */
  note: z.string().nullable(),
  postedAt: TimestampOut,
})
export type GamePublic = z.input<typeof GamePublic>

/** One public game, as the open feed shows it. */
export const PublicGameResponse = z.object({ game: GamePublic })
export type PublicGameResponse = z.input<typeof PublicGameResponse>

/** A place as others in the game see it (a lineup row). */
export const GamePlaceView = z.object({
  id: Id,
  displayName: z.string(),
  state: PlaceState,
  position: GamePosition.nullable(),
  side: z.number().int().nullable(),
  /** 1-based place in line, for waitlisted places. */
  waitlistPosition: z.number().int().positive().nullable(),
  /** Move-up offers: the place is held until then. */
  offerExpiresAt: TimestampOut.nullable(),
  /** Left after the leave cut-off. */
  late: z.boolean(),
  joinedAt: TimestampOut,
  /** The organiser's own place. */
  isOrganiser: z.boolean(),
  /** Paid marks: the organiser's view and the player's own place only; null elsewhere. */
  paid: z.boolean().nullable(),
})
export type GamePlaceView = z.input<typeof GamePlaceView>

/** The viewer's own place, with what they owe and how to pay it. */
export const MyGamePlace = GamePlaceView.extend({
  amountDue: MoneyVnd,
  paidAt: TimestampOut.nullable(),
  /** Transfer reference for this place (ASCII, put it in the transfer note). */
  paymentRef: z.string().nullable(),
  /** The organiser's account, while something is owed. */
  payee: BankAccount.nullable(),
  /** EMVCo VietQR payload for the amount owed, while unpaid. */
  vietQr: z.string().nullable(),
})
export type MyGamePlace = z.input<typeof MyGamePlace>

export const GAME_EVENT_KINDS = [
  'created',
  'joined',
  'requested',
  'accepted',
  'declined',
  'waitlisted',
  'moved_up',
  'confirmed',
  'lapsed',
  'left',
  'removed',
  'paid',
  'unpaid',
  'no_show',
  'changed',
  'locked',
  'unlocked',
  'cancelled',
  'played',
] as const
export const GameEventKind = z.enum(GAME_EVENT_KINDS)
export type GameEventKind = z.infer<typeof GameEventKind>

export const GameEventView = z.object({
  id: Id,
  kind: GameEventKind,
  at: TimestampOut,
  /** The player the event is about, if any. */
  playerName: z.string().nullable(),
  /** Who caused it: the organiser, the player, or the system (sweeps, payment matching). */
  by: z.enum(['organiser', 'player', 'system']),
  late: z.boolean(),
})
export type GameEventView = z.input<typeof GameEventView>

/** A game as one viewer sees it. */
export const GameView = GamePublic.extend({
  viewerRole: z.enum(['organiser', 'player', 'visitor']),
  /** The share link token: the organiser and players only. */
  shareToken: z.string().nullable(),
  myPlace: MyGamePlace.nullable(),
  /**
   * Places others hold or wait for. The organiser sees every live place and past no-shows,
   * removals and leaves; a player holding a live place sees the confirmed lineup and the
   * waitlist; a visitor sees nobody.
   */
  places: z.array(GamePlaceView),
  /** The organiser's log (newest first, at most 50); empty for everyone else. */
  events: z.array(GameEventView),
  /** Whether the organiser connected SePay (paid marks may then arrive by themselves). */
  autoPaymentMatching: z.boolean(),
})
export type GameView = z.input<typeof GameView>

/** One of the viewer's games (organised or joined). */
export const MyGameItem = z.object({
  game: GamePublic,
  role: z.enum(['organiser', 'player']),
  myPlace: GamePlaceView.nullable(),
  /** Organiser: requests waiting for an answer. */
  pendingRequests: z.number().int().nonnegative(),
  /** Organiser: confirmed places not marked paid on a priced game. */
  unpaid: z.number().int().nonnegative(),
})
export type MyGameItem = z.input<typeof MyGameItem>

export const MyGameList = z.object({ items: z.array(MyGameItem) })

export const OrganiserPaymentAccountView = BankAccount.extend({
  /** Whether a SePay webhook key has been issued. */
  sepayConnected: z.boolean(),
})
export type OrganiserPaymentAccountView = z.input<typeof OrganiserPaymentAccountView>

// ---------------------------------------------------------------------------
// Discovery: open games, and one feed with match posts (ADR 0053, 0054)

const num = () => z.coerce.number()
const int = () => z.coerce.number().int()

const AreaQuery = {
  /** Near a point (with radiusM)... */
  lat: num().optional(),
  lng: num().optional(),
  radiusM: int().optional(),
  /** ...or inside a map box (ADR 0054); distances are then from the box centre. */
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
}

export const GAME_DISCOVERY_LIMITS = {
  /** A map box spans at most this much on each side (degrees, about 220 km). */
  maxBoxDeg: 2,
  pinPageMax: 500,
  pinPageDefault: 300,
} as const

export const OpenFeedQuery = z.object({
  ...AreaQuery,
  /** Kick-off window; defaults to now .. now + 14 days. */
  from: Instant.optional(),
  to: Instant.optional(),
  sport: SportId.optional(),
  format: GameFormat.optional(),
  /** Match posts only: compatible (default for a club) keeps posts that fit the club's level. */
  level: z.enum(['compatible', 'any']).default('compatible'),
  /** Games only: with places left (or a waitlist to join) versus every open game. */
  places: z.enum(['any', 'available']).default('any'),
  cursor: z.string().max(800).optional(),
  limit: int().default(DISCOVERY_LIMITS.pageDefault),
})
export type OpenFeedQuery = z.input<typeof OpenFeedQuery>
export type OpenFeedQueryParsed = z.output<typeof OpenFeedQuery>

export const OpenGameItem = z.object({
  game: GamePublic,
  /** From the search point (or box centre), when the venue location is known. */
  distanceM: z.number().int().nonnegative().nullable(),
})
export type OpenGameItem = z.input<typeof OpenGameItem>

/** One item of the open feed; `kind` tells the card which variant to draw. */
export const OpenFeedItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('match'), match: OpenMatchItem }),
  z.object({ kind: z.literal('game'), game: OpenGameItem }),
])
export type OpenFeedItem = z.input<typeof OpenFeedItem>

export const OpenFeedResponse = z.object({
  /** Soonest kick-off first. */
  items: z.array(OpenFeedItem),
  nextCursor: z.string().nullable(),
  asOf: TimestampOut,
  /** The viewer club's level, when personalised. */
  viewerLevel: LevelRange.nullable(),
})
export type OpenFeedResponse = z.input<typeof OpenFeedResponse>

/**
 * Open games per place for the map (ADR 0054). The key matches the match-post pins: `v:<venueId>`
 * for a directory venue, `p:<lat>,<lng>` (4 decimals) for a free-text venue with a position, so
 * the map can add both counts into one pin.
 */
export const GamePlacePin = z.object({
  key: z.string().min(3).max(80),
  venueId: Id.nullable(),
  venueStatus: VenueStatus.nullable(),
  venueName: z.string(),
  district: District.nullable(),
  /** Average position of the games there (one venue: its pin). */
  location: LatLng,
  /** Open games at this place in the window. */
  count: z.number().int().positive(),
  /** Of `count`, those with a free place. */
  free: z.number().int().nonnegative(),
  /** Games per sport, most first (ties by sport id). */
  sports: z.array(z.object({ sport: SportId, count: z.number().int().positive() })).min(1),
  /** Same field as match pins; games have no club level to compare, so always null. */
  fitsLevel: z.boolean().nullable(),
  next: z.object({
    gameId: Id,
    startsAt: TimestampOut,
    sport: SportId,
    format: GamePlayerFormat,
    placesLeft: z.number().int().nonnegative(),
    pricePerPerson: MoneyVnd,
  }),
})
export type GamePlacePin = z.input<typeof GamePlacePin>

export const GamePinQuery = z.object({
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
  /**
   * Only inside this area's outline (ADR 0067), not its box. An area without an outline holds
   * nothing here. A map box is optional then.
   */
  area: AreaCode.optional(),
  from: Instant.optional(),
  to: Instant.optional(),
  sport: SportId.optional(),
  format: GamePlayerFormat.optional(),
  /** Only games whose level range meets these bands (1 to 5), on either side when given. */
  bandMin: int().min(1).max(5).optional(),
  bandMax: int().min(1).max(5).optional(),
  cursor: z.string().max(600).optional(),
  limit: int().default(GAME_DISCOVERY_LIMITS.pinPageDefault),
})
export type GamePinQuery = z.input<typeof GamePinQuery>
export type GamePinQueryParsed = z.output<typeof GamePinQuery>

export const GamePinResponse = z.object({
  /** Soonest next game first. */
  pins: z.array(GamePlacePin),
  asOf: TimestampOut,
  nextCursor: z.string().nullable(),
  /** Open games matching the filters that have no position and so cannot be pinned. */
  unplaced: z.number().int().nonnegative(),
})
export type GamePinResponse = z.input<typeof GamePinResponse>

/**
 * Open games for the Games map's list (ADR 0055): in a map box (`placement: 'placed'`, the
 * default) or the ones with no position, which no map can show (`placement: 'unplaced'`).
 * Soonest first; one page, `more` says whether there are further games.
 */
export const OpenGameQuery = z.object({
  minLat: num().optional(),
  minLng: num().optional(),
  maxLat: num().optional(),
  maxLng: num().optional(),
  /**
   * Only inside this area's outline (ADR 0067), not its box. An area without an outline holds
   * nothing here. A map box is optional then.
   */
  area: AreaCode.optional(),
  from: Instant.optional(),
  to: Instant.optional(),
  sport: SportId.optional(),
  format: GamePlayerFormat.optional(),
  /** Only games whose level range meets these bands (1 to 5), on either side when given. */
  bandMin: int().min(1).max(5).optional(),
  bandMax: int().min(1).max(5).optional(),
  placement: z.enum(['placed', 'unplaced']).default('placed'),
  limit: int().default(DISCOVERY_LIMITS.pageDefault),
})
export type OpenGameQuery = z.input<typeof OpenGameQuery>
export type OpenGameQueryParsed = z.output<typeof OpenGameQuery>

export const OpenGameList = z.object({
  /** Soonest kick-off first. */
  items: z.array(OpenGameItem),
  /** More games match than the page holds. */
  more: z.boolean(),
  asOf: TimestampOut,
})
export type OpenGameList = z.input<typeof OpenGameList>
