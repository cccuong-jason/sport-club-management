import { z } from 'zod'
import { Id, Problem } from './common'
import {
  ClubBlock,
  ClubBlockList,
  ClubBlockParams,
  DiscoveryProfile,
  DiscoveryProfileInput,
  MapPlaceList,
  MapPlaceQuery,
  OpenMatchPinQuery,
  OpenMatchPinResponse,
  OpenMatchQuery,
  OpenMatchResponse,
  OpponentQuery,
  OpponentSuggestionList,
  VenueSearchQuery,
  VenueSearchResponse,
} from './discovery'
import type { RouteDef } from './routes'

const ClubParams = z.object({ clubId: Id })

const problem = (description: string) => ({ description, schema: Problem })

const searchInvalid = problem(
  'Validation failed: `validation_failed`, or a DiscoveryProblemCode such as `invalid_location`, ' +
    '`radius_too_large`, `invalid_bbox`, `bbox_too_large`, `invalid_time_window`, ' +
    '`time_window_too_large`, `invalid_price_range`, `query_too_short`, `invalid_cursor`',
)
const limited = problem('Too many requests (`rate_limited`); see Retry-After')
const internal = problem('Unexpected error')
const unauthenticated = problem('Not signed in (`unauthenticated`)')
const notFound = problem('Club not found, or the caller is not an active member (`not_found`)')
const forbidden = problem('Club admin role required (`forbidden`)')

/** Discovery routes (ADR 0027). Spread into `routes`. */
export const discoveryRoutes = {
  searchVenues: {
    method: 'get',
    path: '/v1/discovery/venues',
    operationId: 'searchVenues',
    summary:
      'Venues near a point or in a map box: pitch type, open at a time, price for that slot, trust, name',
    tags: ['discovery'],
    auth: 'none',
    query: VenueSearchQuery,
    responses: {
      200: { description: 'One page, best first', schema: VenueSearchResponse },
      400: searchInvalid,
      429: limited,
      500: internal,
    },
  },
  searchOpenMatches: {
    method: 'get',
    path: '/v1/discovery/matches',
    operationId: 'searchOpenMatches',
    summary: 'Public open match posts near a point and in a time window (anonymous view)',
    tags: ['discovery'],
    auth: 'none',
    query: OpenMatchQuery,
    responses: {
      200: { description: 'One page of open posts', schema: OpenMatchResponse },
      400: searchInvalid,
      429: limited,
      500: internal,
    },
  },
  discoverMatchesForClub: {
    method: 'get',
    path: '/v1/clubs/{clubId}/discovery/matches',
    operationId: 'discoverMatchesForClub',
    summary:
      'Open match posts a club can join: level-compatible, not its own, not from clubs it blocked or that blocked it',
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    query: OpenMatchQuery,
    responses: {
      200: { description: 'One page of open posts', schema: OpenMatchResponse },
      400: searchInvalid,
      401: unauthenticated,
      404: notFound,
      429: limited,
      500: internal,
    },
  },
  searchOpenMatchPins: {
    method: 'get',
    path: '/v1/discovery/match-pins',
    operationId: 'searchOpenMatchPins',
    summary:
      'Open match posts in a map box, one pin per place: counts per sport, the next game (anonymous view)',
    tags: ['discovery'],
    auth: 'none',
    query: OpenMatchPinQuery,
    responses: {
      200: {
        description: 'One page of pins, soonest next game first',
        schema: OpenMatchPinResponse,
      },
      400: searchInvalid,
      429: limited,
      500: internal,
    },
  },
  discoverMatchPinsForClub: {
    method: 'get',
    path: '/v1/clubs/{clubId}/discovery/match-pins',
    operationId: 'discoverMatchPinsForClub',
    summary:
      'Map pins of the open posts a club can join, with whether a game at each place fits its level',
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    query: OpenMatchPinQuery,
    responses: {
      200: {
        description: 'One page of pins, soonest next game first',
        schema: OpenMatchPinResponse,
      },
      400: searchInvalid,
      401: unauthenticated,
      404: notFound,
      429: limited,
      500: internal,
    },
  },
  searchMapPlaces: {
    method: 'get',
    path: '/v1/discovery/places',
    operationId: 'searchMapPlaces',
    summary: 'Wards and venues by name, for the map search field (nearest first with lat/lng)',
    tags: ['discovery'],
    auth: 'none',
    query: MapPlaceQuery,
    responses: {
      200: { description: 'Up to `limit` places, wards first', schema: MapPlaceList },
      400: searchInvalid,
      429: limited,
      500: internal,
    },
  },
  suggestOpponents: {
    method: 'get',
    path: '/v1/clubs/{clubId}/discovery/opponents',
    operationId: 'suggestOpponents',
    summary: 'Nearby discoverable clubs of a compatible level, with reason codes',
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    query: OpponentQuery,
    responses: {
      200: { description: 'Suggestions, best first', schema: OpponentSuggestionList },
      400: searchInvalid,
      401: unauthenticated,
      404: notFound,
      409: problem('The club has no discovery profile yet (`discovery_profile_required`)'),
      429: limited,
      500: internal,
    },
  },
  getDiscoveryProfile: {
    method: 'get',
    path: '/v1/clubs/{clubId}/discovery-profile',
    operationId: 'getDiscoveryProfile',
    summary: "The club's own discovery profile",
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    responses: {
      200: { description: 'Profile', schema: DiscoveryProfile },
      401: unauthenticated,
      404: problem('No profile yet, or not a member (`not_found`)'),
      500: internal,
    },
  },
  setDiscoveryProfile: {
    method: 'put',
    path: '/v1/clubs/{clubId}/discovery-profile',
    operationId: 'setDiscoveryProfile',
    summary: 'Create or replace the club discovery profile (admins)',
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    body: DiscoveryProfileInput,
    responses: {
      200: { description: 'Saved profile', schema: DiscoveryProfile },
      400: problem('Validation failed (`validation_failed`)'),
      401: unauthenticated,
      403: forbidden,
      404: notFound,
      500: internal,
    },
  },
  listClubBlocks: {
    method: 'get',
    path: '/v1/clubs/{clubId}/blocks',
    operationId: 'listClubBlocks',
    summary: 'Clubs this club has blocked (admins)',
    tags: ['discovery'],
    auth: 'user',
    params: ClubParams,
    responses: {
      200: { description: 'Blocks, newest first', schema: ClubBlockList },
      401: unauthenticated,
      403: forbidden,
      404: notFound,
      500: internal,
    },
  },
  blockClub: {
    method: 'put',
    path: '/v1/clubs/{clubId}/blocks/{blockedClubId}',
    operationId: 'blockClub',
    summary: 'Block a club: neither side sees the other in discovery. Idempotent',
    tags: ['discovery'],
    auth: 'user',
    params: ClubBlockParams,
    responses: {
      200: { description: 'The block (new or existing)', schema: ClubBlock },
      400: problem('A club cannot block itself (`cannot_block_self`)'),
      401: unauthenticated,
      403: forbidden,
      404: problem('Club not found (`not_found`)'),
      500: internal,
    },
  },
  unblockClub: {
    method: 'delete',
    path: '/v1/clubs/{clubId}/blocks/{blockedClubId}',
    operationId: 'unblockClub',
    summary: 'Remove a block. Idempotent',
    tags: ['discovery'],
    auth: 'user',
    params: ClubBlockParams,
    responses: {
      204: { description: 'Removed (or there was none)' },
      401: unauthenticated,
      403: forbidden,
      404: notFound,
      500: internal,
    },
  },
} satisfies Record<string, RouteDef>
