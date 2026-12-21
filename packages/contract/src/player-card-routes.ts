import { z } from 'zod'
import { Id, Problem } from './common'
import {
  CardVisibilityInput,
  ConductReportInput,
  ConductReportList,
  ConductReportView,
  ConductResolutionInput,
  GivenRatingView,
  MatchRatingsView,
  MatchRostersView,
  OwnPlayerCard,
  PlayerDataExport,
  PlayerProfileInput,
  PlayerProfileView,
  PlayerRatingInput,
  PublicPlayerCard,
  RosterAnswerInput,
  RosterInput,
} from './player-card'
import type { RouteDef } from './routes'

const problem = (description: string) => ({ description, schema: Problem })

const MatchParams = z.object({ clubId: Id, matchId: Id })

const userProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  500: problem('Unexpected error'),
}

const ownCardProblems = {
  ...userProblems,
  404: problem('No player card yet (`profile_required`)'),
}

const clubProblems = {
  ...userProblems,
  403: problem('Club admin role required (`forbidden`)'),
  404: problem('Club or match not found, or not yours (`not_found`)'),
}

export const playerCardRoutes = {
  getOwnPlayerCard: {
    method: 'get',
    path: '/v1/me/player-card',
    operationId: 'getOwnPlayerCard',
    summary: "The caller's own player card with every number (visible to them only)",
    tags: ['player-card'],
    auth: 'user',
    responses: { 200: { description: 'Own card', schema: OwnPlayerCard }, ...ownCardProblems },
  },
  putPlayerProfile: {
    method: 'put',
    path: '/v1/me/player-profile',
    operationId: 'putPlayerProfile',
    summary: 'Create or update the player profile (accepting the current card terms)',
    tags: ['player-card'],
    auth: 'user',
    body: PlayerProfileInput,
    responses: {
      200: { description: 'Saved', schema: OwnPlayerCard },
      ...userProblems,
      409: problem('Terms not accepted or out of date (`consent_required`)'),
    },
  },
  setPlayerCardVisibility: {
    method: 'post',
    path: '/v1/me/player-profile/visibility',
    operationId: 'setPlayerCardVisibility',
    summary: 'Hide the card, or publish it under a share slug',
    tags: ['player-card'],
    auth: 'user',
    body: CardVisibilityInput,
    responses: { 200: { description: 'Saved', schema: PlayerProfileView }, ...ownCardProblems },
  },
  exportPlayerData: {
    method: 'get',
    path: '/v1/me/player-profile/export',
    operationId: 'exportPlayerData',
    summary: 'Download everything held about the caller in the player card domain',
    tags: ['player-card'],
    auth: 'user',
    responses: { 200: { description: 'Export', schema: PlayerDataExport }, ...ownCardProblems },
  },
  deletePlayerProfile: {
    method: 'delete',
    path: '/v1/me/player-profile',
    operationId: 'deletePlayerProfile',
    summary:
      'Delete the card: ratings given stay only as anonymised aggregates, rosters lose the person',
    tags: ['player-card'],
    auth: 'user',
    responses: { 204: { description: 'Deleted' }, ...ownCardProblems },
  },
  getPublicPlayerCard: {
    method: 'get',
    path: '/v1/player-cards/{slug}',
    operationId: 'getPublicPlayerCard',
    summary: 'A public player card by its share slug (no sign-in needed)',
    tags: ['player-card'],
    auth: 'none',
    params: z.object({ slug: z.string().regex(/^[a-z2-7]{13}$/) }),
    responses: {
      200: { description: 'Public card', schema: PublicPlayerCard },
      400: problem('Malformed slug (`validation_failed`)'),
      404: problem('Unknown slug or the card is private (`not_found`)'),
      500: problem('Unexpected error'),
    },
  },
  getMatchRosters: {
    method: 'get',
    path: '/v1/clubs/{clubId}/matches/{matchId}/rosters',
    operationId: 'getMatchRosters',
    summary: 'Both rosters of a match (the other side without user ids)',
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    responses: { 200: { description: 'Rosters', schema: MatchRostersView }, ...clubProblems },
  },
  submitMatchRoster: {
    method: 'put',
    path: '/v1/clubs/{clubId}/matches/{matchId}/roster',
    operationId: 'submitMatchRoster',
    summary: "Submit (or resubmit after a dispute) the club's roster of a played match",
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    body: RosterInput,
    responses: {
      200: { description: 'Submitted', schema: MatchRostersView },
      ...clubProblems,
      409: problem(
        'Refused by the roster rules (`match_not_played`, `roster_window_closed`, `roster_already_confirmed`, `roster_too_small`, `roster_too_large`, `roster_player_not_member`, `roster_player_duplicate`, `roster_player_on_other_side`, `roster_not_supported`)',
      ),
    },
  },
  answerOpponentRoster: {
    method: 'post',
    path: '/v1/clubs/{clubId}/matches/{matchId}/opponent-roster',
    operationId: 'answerOpponentRoster',
    summary: "Confirm or dispute the other side's roster",
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    body: RosterAnswerInput,
    responses: {
      200: { description: 'Answered', schema: MatchRostersView },
      ...clubProblems,
      409: problem(
        'Nothing to answer, or it changed (`roster_not_submitted`, `roster_not_disputable`, `roster_already_confirmed`, `roster_version_changed`)',
      ),
    },
  },
  getMatchPlayerRatings: {
    method: 'get',
    path: '/v1/clubs/{clubId}/matches/{matchId}/player-ratings',
    operationId: 'getMatchPlayerRatings',
    summary: 'Who the caller may rate in this match, and the ratings they gave',
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    responses: { 200: { description: 'Ratings', schema: MatchRatingsView }, ...clubProblems },
  },
  ratePlayer: {
    method: 'put',
    path: '/v1/clubs/{clubId}/matches/{matchId}/player-ratings/{entryId}',
    operationId: 'ratePlayer',
    summary: 'Rate one participant (a second call within the window replaces the rating)',
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams.extend({ entryId: Id }),
    body: PlayerRatingInput,
    responses: {
      200: { description: 'Saved', schema: GivenRatingView },
      ...clubProblems,
      403: problem(
        'Not allowed (`not_a_confirmed_participant`, `cannot_rate_self`, `player_not_rateable`)',
      ),
      404: problem(
        'Club or match not found, or the caller has no card (`not_found`, `profile_required`)',
      ),
      409: problem(
        'Refused by the rating rules (`rosters_not_confirmed`, `rating_window_closed`, `rating_cap_reached`)',
      ),
    },
  },
  listConductReports: {
    method: 'get',
    path: '/v1/clubs/{clubId}/matches/{matchId}/conduct-reports',
    operationId: 'listConductReports',
    summary: 'Fair-play reports of a match, filed by or against the club',
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    responses: { 200: { description: 'Reports', schema: ConductReportList }, ...clubProblems },
  },
  fileConductReport: {
    method: 'post',
    path: '/v1/clubs/{clubId}/matches/{matchId}/conduct-reports',
    operationId: 'fileConductReport',
    summary: 'Report an opposing participant for unfair play (reason code, no free text)',
    tags: ['player-card'],
    auth: 'user',
    params: MatchParams,
    body: ConductReportInput,
    responses: {
      201: { description: 'Filed', schema: ConductReportView },
      ...clubProblems,
      403: problem(
        'Admins only, opponents only, participants only (`forbidden`, `cannot_report_own_player`, `not_a_confirmed_participant`)',
      ),
      409: problem('Refused (`rosters_not_confirmed`, `report_window_closed`, `already_reported`)'),
    },
  },
  acceptConductReport: {
    method: 'post',
    path: '/v1/clubs/{clubId}/conduct-reports/{reportId}/accept',
    operationId: 'acceptConductReport',
    summary: "The reported player's club accepts a report: it is upheld",
    tags: ['player-card'],
    auth: 'user',
    params: z.object({ clubId: Id, reportId: Id }),
    responses: {
      200: { description: 'Upheld', schema: ConductReportView },
      ...clubProblems,
      403: problem('Only the reported club (`forbidden`, `not_reported_club`)'),
      409: problem('Already resolved (`report_not_open`)'),
    },
  },
  operatorResolveConductReport: {
    method: 'post',
    path: '/internal/conduct-reports/{reportId}/resolve',
    operationId: 'operatorResolveConductReport',
    summary: 'An operator upholds or rejects a fair-play report (internal operator token)',
    tags: ['player-card', 'internal'],
    auth: 'operator',
    params: z.object({ reportId: Id }),
    body: ConductResolutionInput,
    responses: {
      200: {
        description: 'Resolved',
        schema: z.object({ id: Id, status: z.enum(['upheld', 'rejected']) }),
      },
      400: problem('Validation failed (`validation_failed`)'),
      401: problem('No valid internal token (`unauthenticated`)'),
      403: problem('Not an operator token (`forbidden`)'),
      404: problem('Unknown report (`not_found`)'),
      409: problem('Already resolved (`report_not_open`)'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
