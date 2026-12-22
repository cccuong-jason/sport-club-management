import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  BankTransactionList,
  CheckinView,
  DepositList,
  FairPlayView,
  MatchAttendanceSheet,
  MatchList,
  MatchPostList,
  MatchPostPublic,
  MatchView,
  PaymentAccountView,
  TeamReputation,
  WebhookAck,
  WebhookKeyIssued,
  matchRoutes,
} from '@scm/contract'
import {
  acceptMatchPost,
  cancelMatch,
  checkInToMatch,
  confirmDepositReceived,
  confirmMatchResult,
  createMatchPost,
  getClubMatch,
  getMatchAttendance,
  getMatchPostByShareToken,
  getPaymentAccount,
  getTeamReputation,
  issueSepayWebhookKey,
  listBankTransactions,
  listClubMatches,
  listMatchDeposits,
  listOpenMatchPosts,
  openMatchPost,
  rateOpponent,
  receivePaymentWebhook,
  reportMatchResult,
  resolveClubContext,
  setMemberMatchAttendance,
  setMyMatchAttendance,
  setOrganiserNote,
  setPaymentAccount,
  type ClubContext,
  type ConfigReader,
  type Database,
  type VenueObservationSink,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

export type MatchDeps = {
  db: Database | null
  auth: Authenticator
  venueSink: VenueObservationSink
  now: () => Date
  /**
   * Committing to a deposit needs a verified phone (ADR 0041). Set from REQUIRE_VERIFIED_PHONE
   * when that is set (env wins); otherwise the config store's `phone_verification` decides.
   */
  requireVerifiedPhoneForDeposits?: boolean
  config?: ConfigReader
}

type MatchRouteName = keyof typeof matchRoutes

/** Dates become ISO strings, exactly as they will travel. */
const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown, status: 200 | 201 = 200) {
  return reply(c, schema, json<z.input<S>>(value), status)
}

/** OpenAPI path template to Hono's: /v1/clubs/{clubId} -> /v1/clubs/:clubId */
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountMatchRoutes(app: Hono, deps: MatchDeps) {
  const requireVerifiedPhone = async (): Promise<boolean> =>
    deps.requireVerifiedPhoneForDeposits ??
    (await deps.config?.get('phone_verification'))?.requireVerifiedPhoneForDeposits ??
    true
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }

  async function caller(c: Context): Promise<Caller> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return who
  }

  /** The caller's context in the club named by the path; any other club is "not found". */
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

  async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
    return schema.parse(raw)
  }

  const r = matchRoutes
  const handlers: Record<MatchRouteName, (c: Context) => Promise<Response>> = {
    createMatch: async (c) => {
      const { ctx } = await club(c, r.createMatch)
      const input = await body(c, r.createMatch.body)
      return send(c, MatchView, await createMatchPost(db(), ctx, input, deps.now()), 201)
    },
    listMatches: async (c) => {
      const { ctx } = await club(c, r.listMatches)
      const q = r.listMatches.query.parse(c.req.query())
      return send(c, MatchList, { items: await listClubMatches(db(), ctx, q.scope, deps.now()) })
    },
    getMatch: async (c) => {
      const { ctx, p } = await club(c, r.getMatch)
      return send(c, MatchView, await getClubMatch(db(), ctx, p.matchId!, deps.now()))
    },
    getMatchAttendance: async (c) => {
      const { ctx, p } = await club(c, r.getMatchAttendance)
      const sheet = await getMatchAttendance(db(), ctx, p.matchId!, deps.now())
      return send(c, MatchAttendanceSheet, sheet)
    },
    setMyMatchAttendance: async (c) => {
      const { ctx, p } = await club(c, r.setMyMatchAttendance)
      const input = await body(c, r.setMyMatchAttendance.body)
      const view = await setMyMatchAttendance(db(), ctx, p.matchId!, input, deps.now())
      return send(c, MatchView, view)
    },
    setMemberMatchAttendance: async (c) => {
      const { ctx, p } = await club(c, r.setMemberMatchAttendance)
      const input = await body(c, r.setMemberMatchAttendance.body)
      return send(
        c,
        MatchAttendanceSheet,
        await setMemberMatchAttendance(db(), ctx, p.matchId!, p.userId!, input, deps.now()),
      )
    },
    setOrganiserNote: async (c) => {
      const { ctx, p } = await club(c, r.setOrganiserNote)
      const input = await body(c, r.setOrganiserNote.body)
      return send(c, MatchView, await setOrganiserNote(db(), ctx, p.matchId!, input, deps.now()))
    },
    openMatch: async (c) => {
      const { ctx, p } = await club(c, r.openMatch)
      return send(c, MatchView, await openMatchPost(db(), ctx, p.matchId!, deps.now()))
    },
    listOpenMatches: async (c) => {
      const { ctx } = await club(c, r.listOpenMatches)
      return send(c, MatchPostList, { items: await listOpenMatchPosts(db(), ctx, deps.now()) })
    },
    getMatchByShareToken: async (c) => {
      const p = r.getMatchByShareToken.params.parse(c.req.param())
      return send(
        c,
        MatchPostPublic,
        await getMatchPostByShareToken(db(), p.shareToken, deps.now()),
      )
    },
    acceptMatch: async (c) => {
      const { ctx } = await club(c, r.acceptMatch)
      const input = await body(c, r.acceptMatch.body)
      return send(
        c,
        MatchView,
        await acceptMatchPost(db(), ctx, input.shareToken, deps.now(), {
          requireVerifiedPhoneForDeposits: await requireVerifiedPhone(),
        }),
      )
    },
    cancelMatch: async (c) => {
      const { ctx, p } = await club(c, r.cancelMatch)
      // The body (a reason) is optional: no body means `team_decision`.
      const raw = (await c.req.text()).trim()
      let parsed: unknown = undefined
      if (raw) {
        try {
          parsed = JSON.parse(raw)
        } catch {
          throw new HttpProblem('bad_request', 'Body must be JSON')
        }
      }
      const input = r.cancelMatch.body.parse(parsed)
      return send(c, MatchView, await cancelMatch(db(), ctx, p.matchId!, deps.now(), input))
    },
    reportMatchResult: async (c) => {
      const { ctx, p } = await club(c, r.reportMatchResult)
      const input = await body(c, r.reportMatchResult.body)
      return send(c, MatchView, await reportMatchResult(db(), ctx, p.matchId!, input, deps.now()))
    },
    confirmMatchResult: async (c) => {
      const { ctx, p } = await club(c, r.confirmMatchResult)
      return send(c, MatchView, await confirmMatchResult(db(), ctx, p.matchId!, deps.now()))
    },
    rateOpponent: async (c) => {
      const { ctx, p } = await club(c, r.rateOpponent)
      const input = await body(c, r.rateOpponent.body)
      return send(
        c,
        FairPlayView,
        await rateOpponent(db(), ctx, p.matchId!, input, deps.now()),
        201,
      )
    },
    checkIn: async (c) => {
      const { ctx, p } = await club(c, r.checkIn)
      const input = await body(c, r.checkIn.body)
      const res = await checkInToMatch(db(), ctx, p.matchId!, input, deps.venueSink, deps.now())
      return send(c, CheckinView, res, 201)
    },
    listDeposits: async (c) => {
      const { ctx, p } = await club(c, r.listDeposits)
      return send(c, DepositList, {
        items: await listMatchDeposits(db(), ctx, p.matchId!, deps.now()),
      })
    },
    confirmDepositReceived: async (c) => {
      const { ctx, p } = await club(c, r.confirmDepositReceived)
      const view = await confirmDepositReceived(db(), ctx, p.matchId!, p.depositId!, deps.now())
      return send(c, MatchView, view)
    },
    getPaymentAccount: async (c) => {
      const { ctx } = await club(c, r.getPaymentAccount)
      const account = await getPaymentAccount(db(), ctx)
      if (!account) throw new HttpProblem('not_found', 'No payment account yet')
      return send(c, PaymentAccountView, account)
    },
    setPaymentAccount: async (c) => {
      const { ctx } = await club(c, r.setPaymentAccount)
      const input = await body(c, r.setPaymentAccount.body)
      return send(c, PaymentAccountView, await setPaymentAccount(db(), ctx, input))
    },
    issueSepayWebhookKey: async (c) => {
      const { ctx } = await club(c, r.issueSepayWebhookKey)
      return send(c, WebhookKeyIssued, await issueSepayWebhookKey(db(), ctx), 201)
    },
    listBankTransactions: async (c) => {
      const { ctx } = await club(c, r.listBankTransactions)
      const q = r.listBankTransactions.query.parse(c.req.query())
      return send(c, BankTransactionList, {
        items: await listBankTransactions(db(), ctx, q.status),
      })
    },
    sepayWebhook: async (c) => {
      const raw = await c.req.text()
      try {
        await receivePaymentWebhook(
          db(),
          c.req.param('clubId') ?? '',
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
    getTeamReputation: async (c) => {
      const who = await caller(c)
      const p = r.getTeamReputation.params.parse(c.req.param())
      return send(c, TeamReputation, await getTeamReputation(db(), who, p.clubId, deps.now()))
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [MatchRouteName, (c: Context) => Promise<Response>]
  >) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
