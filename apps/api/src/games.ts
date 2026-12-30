import type { Context, Hono } from 'hono'
import { z } from 'zod'
import {
  BankAccount,
  CancelGameInput,
  GameInput,
  GamePinQuery,
  GamePinResponse,
  GameUpdateInput,
  GameView,
  Id,
  JoinGameInput,
  MyGameList,
  OpenFeedQuery,
  OpenFeedResponse,
  OrganiserPaymentAccountView,
  PublicGameResponse,
  SetPlacePaidInput,
  WebhookAck,
  WebhookKeyIssued,
  gameRoutes,
} from '@scm/contract'
import {
  acceptGamePlace,
  cancelGame,
  confirmGamePlace,
  createGame,
  getGame,
  getOrganiserPaymentAccount,
  getPublicGame,
  issueOrganiserSepayKey,
  joinGame,
  leaveGame,
  listMyGames,
  lockGameLineup,
  markGameNoShow,
  receiveOrganiserPaymentWebhook,
  removeGamePlace,
  resolveClubContext,
  searchOpenFeed,
  searchOpenGamePins,
  setGamePlacePaid,
  setOrganiserPaymentAccount,
  unlockGameLineup,
  updateGame,
  type ClubContext,
  type Database,
  type UserContext,
} from '@scm/core'
import type { Authenticator } from './auth'
import { sendCached } from './cache'
import { defaultDiscoveryLimiters, PRIVATE_SEARCH_CACHE, PUBLIC_SEARCH_CACHE } from './discovery'
import { HttpProblem } from './problem'
import { enforce, rateKey, type RateLimiter } from './rate-limit'
import { reply } from './respond'

/*
 * Games individual players join (ADR 0053). A game belongs to its organiser, not to a club:
 * the caller is a person (UserContext), and a club only takes part when the organiser opens a
 * game for one (createGame with clubId) or a club reads the feed with its own filters.
 */

export type GameDeps = {
  db: Database | null
  auth: Authenticator
  now: () => Date
  /** The discovery budgets (anonymous per address, signed in per user). */
  limiters?: { anonymous: RateLimiter; user: RateLimiter }
}

type GameRouteName = keyof typeof gameRoutes

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown, status: 200 | 201 = 200) {
  c.header('cache-control', 'no-store')
  return reply(c, schema, json<z.input<S>>(value), status)
}

const GameParams = z.object({ gameId: Id })
const PlaceParams = z.object({ gameId: Id, placeId: Id })
const ClubParams = z.object({ clubId: Id })
const MyGamesQuery = z.object({ scope: z.enum(['active', 'past']).default('active') })
const GameQuery = z.object({ shareToken: z.string().min(16).max(64).optional() })

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountGameRoutes(app: Hono, deps: GameDeps) {
  const limiters = deps.limiters ?? defaultDiscoveryLimiters(deps.db ?? null)
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  async function caller(c: Context): Promise<UserContext> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return { userId: who.userId }
  }

  /** The caller's context in a club they belong to; any other club is "not found". */
  async function clubOf(user: UserContext, clubId: string): Promise<ClubContext> {
    const { ctx } = await resolveClubContext(db(), user, clubId)
    if (!ctx || ctx.clubId !== clubId) throw new HttpProblem('not_found')
    return ctx
  }

  async function body(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
  }

  /** Optional JSON body: an empty body is `{}`. */
  async function optionalBody(c: Context): Promise<unknown> {
    const raw = (await c.req.text()).trim()
    if (raw === '') return {}
    try {
      return JSON.parse(raw) as unknown
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
  }

  async function limitPublic(c: Context) {
    const header = c.req.header('authorization')
    const who = header ? await deps.auth.authenticate(header) : null
    enforce(
      c,
      await (who ? limiters.user : limiters.anonymous).take(
        rateKey(c, who?.userId ?? null),
        deps.now().getTime(),
      ),
    )
  }

  const game = (c: Context) => GameParams.parse(c.req.param()).gameId
  const place = (c: Context) => PlaceParams.parse(c.req.param())

  const handlers: Record<GameRouteName, (c: Context) => Promise<Response>> = {
    createGame: async (c) => {
      const user = await caller(c)
      const input = GameInput.parse(await body(c))
      const actor = input.clubId ? await clubOf(user, input.clubId) : user
      return send(c, GameView, await createGame(db(), actor, input, deps.now()), 201)
    },
    getGame: async (c) => {
      const user = await caller(c)
      const q = GameQuery.parse(c.req.query())
      return send(c, GameView, await getGame(db(), user, game(c), { shareToken: q.shareToken }))
    },
    updateGame: async (c) => {
      const user = await caller(c)
      const input = GameUpdateInput.parse(await body(c))
      return send(c, GameView, await updateGame(db(), user, game(c), input, deps.now()))
    },
    joinGame: async (c) => {
      const user = await caller(c)
      const input = JoinGameInput.parse(await optionalBody(c))
      return send(c, GameView, await joinGame(db(), user, game(c), input, deps.now()))
    },
    leaveGame: async (c) => {
      const user = await caller(c)
      return send(c, GameView, await leaveGame(db(), user, game(c), deps.now()))
    },
    confirmGamePlace: async (c) => {
      const user = await caller(c)
      return send(c, GameView, await confirmGamePlace(db(), user, game(c), deps.now()))
    },
    acceptGamePlace: async (c) => {
      const user = await caller(c)
      const p = place(c)
      return send(c, GameView, await acceptGamePlace(db(), user, p.gameId, p.placeId, deps.now()))
    },
    removeGamePlace: async (c) => {
      const user = await caller(c)
      const p = place(c)
      return send(c, GameView, await removeGamePlace(db(), user, p.gameId, p.placeId, deps.now()))
    },
    setGamePlacePaid: async (c) => {
      const user = await caller(c)
      const p = place(c)
      const input = SetPlacePaidInput.parse(await body(c))
      return send(
        c,
        GameView,
        await setGamePlacePaid(db(), user, p.gameId, p.placeId, input.paid, deps.now()),
      )
    },
    markGameNoShow: async (c) => {
      const user = await caller(c)
      const p = place(c)
      return send(c, GameView, await markGameNoShow(db(), user, p.gameId, p.placeId, deps.now()))
    },
    lockGame: async (c) => {
      const user = await caller(c)
      return send(c, GameView, await lockGameLineup(db(), user, game(c), deps.now()))
    },
    unlockGame: async (c) => {
      const user = await caller(c)
      return send(c, GameView, await unlockGameLineup(db(), user, game(c), deps.now()))
    },
    cancelGame: async (c) => {
      const user = await caller(c)
      const input = CancelGameInput.parse(await optionalBody(c))
      return send(c, GameView, await cancelGame(db(), user, game(c), input, deps.now()))
    },
    listMyGames: async (c) => {
      const user = await caller(c)
      const q = MyGamesQuery.parse(c.req.query())
      return send(c, MyGameList, await listMyGames(db(), user, { scope: q.scope, now: deps.now() }))
    },
    getOrganiserPaymentAccount: async (c) => {
      const user = await caller(c)
      return send(c, OrganiserPaymentAccountView, await getOrganiserPaymentAccount(db(), user))
    },
    setOrganiserPaymentAccount: async (c) => {
      const user = await caller(c)
      const input = BankAccount.parse(await body(c))
      return send(
        c,
        OrganiserPaymentAccountView,
        await setOrganiserPaymentAccount(db(), user, input),
      )
    },
    issueOrganiserSepayKey: async (c) => {
      const user = await caller(c)
      return send(c, WebhookKeyIssued, await issueOrganiserSepayKey(db(), user), 201)
    },
    organiserSepayWebhook: async (c) => {
      const raw = await c.req.text()
      try {
        await receiveOrganiserPaymentWebhook(
          db(),
          c.req.param('userId') ?? '',
          c.req.header('authorization'),
          raw,
          undefined,
          deps.now(),
        )
      } catch (e) {
        if (
          e &&
          typeof e === 'object' &&
          'problemCode' in e &&
          e.problemCode === 'webhook_unauthorized'
        ) {
          throw new HttpProblem('unauthenticated', undefined, undefined, 'webhook_unauthorized')
        }
        throw e
      }
      // SePay counts a delivery as successful only with exactly this body.
      return reply(c, WebhookAck, { success: true })
    },
    searchOpenFeed: async (c) => {
      await limitPublic(c)
      const q = OpenFeedQuery.parse(c.req.query())
      const res = await searchOpenFeed(db(), null, q, { now: deps.now() })
      return sendCached(c, OpenFeedResponse, res, PUBLIC_SEARCH_CACHE)
    },
    discoverFeedForClub: async (c) => {
      const user = await caller(c)
      enforce(c, await limiters.user.take(rateKey(c, user.userId), deps.now().getTime()))
      const p = ClubParams.parse(c.req.param())
      const ctx = await clubOf(user, p.clubId)
      const q = OpenFeedQuery.parse(c.req.query())
      const res = await searchOpenFeed(db(), ctx, q, { now: deps.now() })
      return sendCached(c, OpenFeedResponse, res, PRIVATE_SEARCH_CACHE)
    },
    getPublicGame: async (c) => {
      await limitPublic(c)
      // Kept by the problem answers: a cache must not remember that a game was not there.
      c.header('cache-control', 'no-store')
      const res = { game: await getPublicGame(db(), game(c)) }
      return sendCached(c, PublicGameResponse, res, PUBLIC_SEARCH_CACHE)
    },
    searchGamePins: async (c) => {
      await limitPublic(c)
      const q = GamePinQuery.parse(c.req.query())
      const res = await searchOpenGamePins(db(), q, { now: deps.now() })
      return sendCached(c, GamePinResponse, res, PUBLIC_SEARCH_CACHE)
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [GameRouteName, (c: Context) => Promise<Response>]
  >) {
    const route = gameRoutes[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
