import { z } from 'zod'
import { Id, Problem } from './common'
import {
  CancelGameInput,
  GameInput,
  GamePinQuery,
  GamePinResponse,
  GameUpdateInput,
  GameView,
  JoinGameInput,
  MyGameList,
  OpenFeedQuery,
  OpenFeedResponse,
  OrganiserPaymentAccountView,
  PublicGameResponse,
  SetPlacePaidInput,
} from './games'
import { BankAccount } from './match-parties'
import { SepayWebhookBody, WebhookAck, WebhookKeyIssued } from './matches'
import type { RouteDef } from './routes'

const GameParams = z.object({ gameId: Id })
const PlaceParams = z.object({ gameId: Id, placeId: Id })
const ClubParams = z.object({ clubId: Id })
const OrganiserParams = z.object({ userId: Id })

const problem = (description: string) => ({ description, schema: Problem })

const base = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  404: problem('Game or place not found, or not visible to the caller (`not_found`)'),
  500: problem('Unexpected error'),
}

/** A refusal by the game rules; `code` is one of GameProblemCode. */
const rules = {
  ...base,
  400: problem(
    'Validation failed (`validation_failed`), or the sport refuses it (`sport_not_supported`, `format_not_supported`), or a position or side the game has not (`position_required`, `position_not_in_game`, `side_not_in_game`)',
  ),
  403: problem('Organiser only (`not_organiser`), or a club admin role required (`forbidden`)'),
  409: problem(
    'The game or place is not in a state that allows this (`game_not_open`, `game_started`, `already_in_game`, `offer_expired`, ...)',
  ),
}

const searchInvalid = problem(
  'Validation failed: `validation_failed`, or a DiscoveryProblemCode such as `invalid_location`, ' +
    '`radius_too_large`, `invalid_bbox`, `bbox_too_large`, `invalid_time_window`, `invalid_cursor`',
)

const game = (
  path: string,
  operationId: string,
  summary: string,
  extra: Partial<RouteDef> = {},
): RouteDef => ({
  method: 'post',
  path,
  operationId,
  summary,
  tags: ['games'],
  auth: 'user',
  params: GameParams,
  responses: {
    200: { description: 'The game as the caller now sees it', schema: GameView },
    ...rules,
  },
  ...extra,
})

/** Games individual players join (ADR 0053). Spread into `routes`. */
export const gameRoutes = {
  createGame: {
    method: 'post',
    path: '/v1/games',
    operationId: 'createGame',
    summary: 'Open a game: sport, format, venue, time, places, price per person, join mode',
    tags: ['games'],
    auth: 'user',
    body: GameInput,
    responses: {
      201: { description: 'The new game', schema: GameView },
      ...rules,
      409: problem('A priced game needs the organiser account (`payment_account_required`)'),
    },
  },
  getGame: {
    method: 'get',
    path: '/v1/games/{gameId}',
    operationId: 'getGame',
    summary: 'A game as the caller sees it (organiser, player or visitor)',
    tags: ['games'],
    auth: 'user',
    params: GameParams,
    query: z.object({ shareToken: z.string().min(16).max(64).optional() }),
    responses: { 200: { description: 'The game', schema: GameView }, ...base },
  },
  updateGame: game('/v1/games/{gameId}', 'updateGame', 'Change time, venue or terms (organiser)', {
    method: 'patch',
    body: GameUpdateInput,
  }),
  joinGame: game(
    '/v1/games/{gameId}/join',
    'joinGame',
    'Take a free place, request one, or join the waitlist',
    { body: JoinGameInput },
  ),
  leaveGame: game(
    '/v1/games/{gameId}/leave',
    'leaveGame',
    'Leave a place or the waitlist; after the cut-off it counts as a late leave',
  ),
  confirmGamePlace: game(
    '/v1/games/{gameId}/confirm',
    'confirmGamePlace',
    'Confirm a place offered from the waitlist before its deadline',
  ),
  acceptGamePlace: game(
    '/v1/games/{gameId}/places/{placeId}/accept',
    'acceptGamePlace',
    'Accept a request (organiser): a place, or the waitlist when full',
    { params: PlaceParams },
  ),
  removeGamePlace: game(
    '/v1/games/{gameId}/places/{placeId}/remove',
    'removeGamePlace',
    'Remove a player or turn a request down (organiser)',
    { params: PlaceParams },
  ),
  setGamePlacePaid: game(
    '/v1/games/{gameId}/places/{placeId}/paid',
    'setGamePlacePaid',
    'Mark a confirmed place paid or unpaid (organiser)',
    { params: PlaceParams, body: SetPlacePaidInput },
  ),
  markGameNoShow: game(
    '/v1/games/{gameId}/places/{placeId}/no-show',
    'markGameNoShow',
    'Mark a confirmed player as a no-show after kick-off (organiser)',
    { params: PlaceParams },
  ),
  lockGame: game('/v1/games/{gameId}/lock', 'lockGame', 'Close the lineup (organiser)'),
  unlockGame: game('/v1/games/{gameId}/unlock', 'unlockGame', 'Reopen the lineup (organiser)'),
  cancelGame: game('/v1/games/{gameId}/cancel', 'cancelGame', 'Cancel the game (organiser)', {
    body: CancelGameInput,
  }),
  listMyGames: {
    method: 'get',
    path: '/v1/me/games',
    operationId: 'listMyGames',
    summary: 'Games the caller organises or holds (or held) a place in',
    tags: ['games'],
    auth: 'user',
    query: z.object({ scope: z.enum(['active', 'past']).default('active') }),
    responses: {
      200: { description: 'Soonest first (active), latest first (past)', schema: MyGameList },
      401: base[401],
      500: base[500],
    },
  },
  getOrganiserPaymentAccount: {
    method: 'get',
    path: '/v1/me/payment-account',
    operationId: 'getOrganiserPaymentAccount',
    summary: "The caller's own receiving account for game payments",
    tags: ['games', 'payments'],
    auth: 'user',
    responses: {
      200: { description: 'Account', schema: OrganiserPaymentAccountView },
      401: base[401],
      404: problem('No account yet (`not_found`)'),
      500: base[500],
    },
  },
  setOrganiserPaymentAccount: {
    method: 'put',
    path: '/v1/me/payment-account',
    operationId: 'setOrganiserPaymentAccount',
    summary: "Set the caller's receiving account; players of their games pay here directly",
    tags: ['games', 'payments'],
    auth: 'user',
    body: BankAccount,
    responses: {
      200: { description: 'Saved', schema: OrganiserPaymentAccountView },
      400: base[400],
      401: base[401],
      500: base[500],
    },
  },
  issueOrganiserSepayKey: {
    method: 'post',
    path: '/v1/me/payment-account/sepay-key',
    operationId: 'issueOrganiserSepayKey',
    summary:
      'Issue (or rotate) the API key SePay sends with webhooks for game payments; shown once',
    tags: ['games', 'payments'],
    auth: 'user',
    responses: {
      201: { description: 'Key issued', schema: WebhookKeyIssued },
      401: base[401],
      409: problem('Set a payment account first (`payment_account_required`)'),
      500: base[500],
    },
  },
  organiserSepayWebhook: {
    method: 'post',
    path: '/v1/webhooks/sepay/organisers/{userId}',
    operationId: 'organiserSepayWebhook',
    summary:
      'SePay webhook for an organiser account (Authorization: Apikey <key>): marks a game place paid on an exact reference and amount',
    tags: ['payments'],
    auth: 'none',
    params: OrganiserParams,
    body: SepayWebhookBody,
    responses: {
      200: { description: 'Recorded (or already recorded)', schema: WebhookAck },
      400: problem('Validation failed'),
      401: problem('Missing or wrong API key (`webhook_unauthorized`)'),
      500: problem('Unexpected error'),
    },
  },
  searchOpenFeed: {
    method: 'get',
    path: '/v1/discovery/feed',
    operationId: 'searchOpenFeed',
    summary: 'Open match posts and open games together, soonest first (anonymous view)',
    tags: ['discovery', 'games'],
    auth: 'none',
    query: OpenFeedQuery,
    responses: {
      200: { description: 'One page of the feed', schema: OpenFeedResponse },
      400: searchInvalid,
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: base[500],
    },
  },
  discoverFeedForClub: {
    method: 'get',
    path: '/v1/clubs/{clubId}/discovery/feed',
    operationId: 'discoverFeedForClub',
    summary:
      'The open feed for a club: match posts it can take (level-compatible, not its own, not blocked) and open games',
    tags: ['discovery', 'games'],
    auth: 'user',
    params: ClubParams,
    query: OpenFeedQuery,
    responses: {
      200: { description: 'One page of the feed', schema: OpenFeedResponse },
      400: searchInvalid,
      401: base[401],
      404: problem('Club not found, or the caller is not an active member (`not_found`)'),
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: base[500],
    },
  },
  getPublicGame: {
    method: 'get',
    path: '/v1/discovery/games/{gameId}',
    operationId: 'getPublicGame',
    summary: 'One public game in any status, as the open feed shows it (anonymous view)',
    tags: ['discovery', 'games'],
    auth: 'none',
    params: GameParams,
    responses: {
      200: {
        description:
          'The game. May be a few minutes old (see Cache-Control): `/v1/games/{gameId}` and joining always answer from the current state',
        schema: PublicGameResponse,
      },
      400: problem('The id is not a UUID (`validation_failed`)'),
      404: problem('No such game, or it is not public: the same answer (`not_found`)'),
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: base[500],
    },
  },
  searchGamePins: {
    method: 'get',
    path: '/v1/discovery/game-pins',
    operationId: 'searchGamePins',
    summary: 'Open games in a map box, one pin per place (ADR 0054)',
    tags: ['discovery', 'games'],
    auth: 'none',
    query: GamePinQuery,
    responses: {
      200: { description: 'Pins, soonest next game first', schema: GamePinResponse },
      400: searchInvalid,
      429: problem('Too many requests (`rate_limited`); see Retry-After'),
      500: base[500],
    },
  },
} satisfies Record<string, RouteDef>
