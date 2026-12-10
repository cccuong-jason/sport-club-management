import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  ConductReportList,
  ConductReportView,
  GivenRatingView,
  MatchRatingsView,
  MatchRostersView,
  OwnPlayerCard,
  PlayerDataExport,
  PlayerProfileView,
  PublicPlayerCard,
  playerCardRoutes,
} from '@scm/contract'
import {
  acceptConductReport,
  answerOpponentRoster,
  deletePlayerProfile,
  exportPlayerData,
  fileConductReport,
  getMatchPlayerRatings,
  getMatchRosters,
  getOwnPlayerCard,
  getPublicPlayerCard,
  listConductReports,
  noCardImageRenderer,
  operatorResolveConductReport,
  PLAYER_CARD_RULES,
  ratePlayer,
  resolveClubContext,
  setCardVisibility,
  submitMatchRoster,
  upsertPlayerProfile,
  type ClubContext,
  type ConfigReader,
  type Database,
  type PlayerCardImageRenderer,
  type PlayerCardRules,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Player card routes (ADR 0039). Own-card routes act for the signed-in user; match routes
 * take the club from the path, which must be the caller's; the public card is read by slug
 * without auth. Projections (reputation, level, attribute values) are written by the
 * worker's player_stats_refresh job, so they follow writes within one job period.
 */

export type PlayerCardDeps = {
  db: Database | null
  auth: Authenticator
  internalAuth?: InternalAuth
  now: () => Date
  cardRenderer?: PlayerCardImageRenderer
  /** The config store (ADR 0044): rules are read per request; without it, the code's defaults. */
  config?: ConfigReader
  /** Tests only: fixed rules instead of the store. */
  playerCardRules?: PlayerCardRules
}

type RouteName = keyof typeof playerCardRoutes

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown, status: 200 | 201 = 200) {
  return reply(c, schema, json<z.input<S>>(value), status)
}

export function mountPlayerCardRoutes(app: Hono, deps: PlayerCardDeps) {
  const rules = async (): Promise<PlayerCardRules> =>
    deps.playerCardRules ?? (await deps.config?.get('player_card')) ?? PLAYER_CARD_RULES
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internalAuth: InternalAuth = deps.internalAuth ?? (() => null)
  const renderer = deps.cardRenderer ?? noCardImageRenderer

  async function caller(c: Context): Promise<Caller> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return who
  }

  async function club(
    c: Context,
    route: { params?: z.ZodObject },
  ): Promise<{ ctx: ClubContext; p: Record<string, string> }> {
    const who = await caller(c)
    const p = (route.params?.parse(c.req.param()) ?? {}) as Record<string, string>
    const { ctx } = await resolveClubContext(db(), who, p.clubId)
    if (!ctx || ctx.clubId !== p.clubId) throw new HttpProblem('not_found')
    return { ctx, p }
  }

  async function body(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
  }

  const r = playerCardRoutes
  const handlers: Record<RouteName, (c: Context) => Promise<Response>> = {
    getOwnPlayerCard: async (c) => {
      const who = await caller(c)
      return send(c, OwnPlayerCard, await getOwnPlayerCard(db(), who, await rules()))
    },
    putPlayerProfile: async (c) => {
      const who = await caller(c)
      const input = r.putPlayerProfile.body.parse(await body(c))
      return send(
        c,
        OwnPlayerCard,
        await upsertPlayerProfile(db(), who, input, deps.now(), await rules()),
      )
    },
    setPlayerCardVisibility: async (c) => {
      const who = await caller(c)
      const input = r.setPlayerCardVisibility.body.parse(await body(c))
      return send(c, PlayerProfileView, await setCardVisibility(db(), who, input, deps.now()))
    },
    exportPlayerData: async (c) => {
      const who = await caller(c)
      const data = await exportPlayerData(db(), who, deps.now(), await rules())
      c.header('content-disposition', 'attachment; filename="player-card-export.json"')
      return send(c, PlayerDataExport, data)
    },
    deletePlayerProfile: async (c) => {
      const who = await caller(c)
      await deletePlayerProfile(db(), who, deps.now(), await rules())
      return c.body(null, 204)
    },
    getPublicPlayerCard: async (c) => {
      const p = r.getPublicPlayerCard.params.parse(c.req.param())
      const card = await getPublicPlayerCard(db(), p.slug, deps.now(), renderer, await rules())
      // Shared links are hit by preview bots; a short cache keeps them cheap.
      c.header('cache-control', 'public, max-age=300')
      return send(c, PublicPlayerCard, card)
    },
    getMatchRosters: async (c) => {
      const { ctx, p } = await club(c, r.getMatchRosters)
      return send(
        c,
        MatchRostersView,
        await getMatchRosters(db(), ctx, p.matchId!, deps.now(), await rules()),
      )
    },
    submitMatchRoster: async (c) => {
      const { ctx, p } = await club(c, r.submitMatchRoster)
      const input = r.submitMatchRoster.body.parse(await body(c))
      return send(
        c,
        MatchRostersView,
        await submitMatchRoster(db(), ctx, p.matchId!, input, deps.now(), await rules()),
      )
    },
    answerOpponentRoster: async (c) => {
      const { ctx, p } = await club(c, r.answerOpponentRoster)
      const input = r.answerOpponentRoster.body.parse(await body(c))
      return send(
        c,
        MatchRostersView,
        await answerOpponentRoster(db(), ctx, p.matchId!, input, deps.now(), await rules()),
      )
    },
    getMatchPlayerRatings: async (c) => {
      const { ctx, p } = await club(c, r.getMatchPlayerRatings)
      return send(
        c,
        MatchRatingsView,
        await getMatchPlayerRatings(db(), ctx, p.matchId!, deps.now(), await rules()),
      )
    },
    ratePlayer: async (c) => {
      const { ctx, p } = await club(c, r.ratePlayer)
      const input = r.ratePlayer.body.parse(await body(c))
      return send(
        c,
        GivenRatingView,
        await ratePlayer(db(), ctx, p.matchId!, p.entryId!, input, deps.now(), await rules()),
      )
    },
    listConductReports: async (c) => {
      const { ctx, p } = await club(c, r.listConductReports)
      return send(c, ConductReportList, {
        items: await listConductReports(db(), ctx, p.matchId!, deps.now()),
      })
    },
    fileConductReport: async (c) => {
      const { ctx, p } = await club(c, r.fileConductReport)
      const input = r.fileConductReport.body.parse(await body(c))
      return send(
        c,
        ConductReportView,
        await fileConductReport(db(), ctx, p.matchId!, input, deps.now(), await rules()),
        201,
      )
    },
    acceptConductReport: async (c) => {
      const { ctx, p } = await club(c, r.acceptConductReport)
      return send(
        c,
        ConductReportView,
        await acceptConductReport(db(), ctx, p.reportId!, deps.now()),
      )
    },
    operatorResolveConductReport: async (c) => {
      const who = authorize(c, internalAuth, 'operator')
      const p = r.operatorResolveConductReport.params.parse(c.req.param())
      const input = r.operatorResolveConductReport.body.parse(await body(c))
      const res = await operatorResolveConductReport(
        db(),
        { kind: 'operator', id: who.id },
        p.reportId,
        input,
        deps.now(),
      )
      return reply(c, r.operatorResolveConductReport.responses[200].schema, res)
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [RouteName, (c: Context) => Promise<Response>]
  >) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
