import { z } from 'zod'
import { AreaCode, AreaSummary } from './areas'
import { Id, Problem } from './common'
import { SportId } from './matches'
import type { RouteDef } from './routes'

/*
 * Where the caller really played (ADR 0077): wards by games and club matches that took place with
 * them present. Wards say where a person lives, so only the caller reads it: no address, share
 * link or cache holds it for anybody else.
 */

export const PLAYED_GAMES_MAX = 100

const Count = z.number().int().nonnegative()

export const PlayedWards = z.object({
  /** Most games first, then by code. */
  wards: z.array(AreaSummary.extend({ games: z.number().int().positive() })),
  /** Every game that counts, those without a ward included. */
  games: Count,
  /** Games at a place nobody can tell the ward of. They are in no ward above. */
  withoutWard: Count,
})
export type PlayedWards = z.infer<typeof PlayedWards>

export const PlayedGamesQuery = z.object({
  /** A ward by its GSO code, or `none` for the games without one. */
  ward: z.union([AreaCode, z.literal('none')]),
})
export type PlayedGamesQuery = z.infer<typeof PlayedGamesQuery>

export const PlayedGame = z.object({
  /** `game`: people joined it one by one (ADR 0053). `match`: two clubs played (ADR 0021). */
  kind: z.enum(['game', 'match']),
  id: Id,
  /** The club the caller played for in a match; null for a game. */
  clubId: Id.nullable(),
  sport: SportId,
  startsAt: z.iso.datetime({ offset: true }),
  venueName: z.string(),
})
export type PlayedGame = z.infer<typeof PlayedGame>

export const PlayedGameList = z.object({
  /** Latest first, at most PLAYED_GAMES_MAX. */
  items: z.array(PlayedGame),
  more: z.boolean(),
})
export type PlayedGameList = z.infer<typeof PlayedGameList>

const problem = (description: string) => ({ description, schema: Problem })
const unauthenticated = problem('Not signed in (`unauthenticated`)')
const internal = problem('Unexpected error')

export const playedWardsRoutes = {
  getMyWards: {
    method: 'get',
    path: '/v1/me/wards',
    operationId: 'getMyWards',
    summary: 'The wards the caller really played in, with the number of games. Theirs only',
    tags: ['me', 'map'],
    auth: 'user',
    responses: {
      200: { description: 'Most games first; never cached', schema: PlayedWards },
      401: unauthenticated,
      500: internal,
    },
  },
  listMyPlayedGames: {
    method: 'get',
    path: '/v1/me/played-games',
    operationId: 'listMyPlayedGames',
    summary: "The caller's games in one ward, or those without a ward",
    tags: ['me', 'map'],
    auth: 'user',
    query: PlayedGamesQuery,
    responses: {
      200: { description: 'Latest first; never cached', schema: PlayedGameList },
      400: problem('Not a ward code or `none` (`validation_failed`)'),
      401: unauthenticated,
      500: internal,
    },
  },
} satisfies Record<string, RouteDef>
