import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  MatchEventList,
  MatchView,
  SettlementObligationList,
  SettlementObligationView,
  settlementRoutes,
} from '@scm/contract'
import {
  answerSettlementWaiver,
  confirmObligationReceipt,
  getObligation,
  listMatchEvents,
  listObligations,
  markObligationPaid,
  openObligationDispute,
  operatorResolveObligation,
  proposeSettlementWaiver,
  resolveClubContext,
  resolveObligationDispute,
  writeOffObligation,
  type ClubContext,
  type Database,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Settlement routes (ADR 0026). Same conventions as the match routes: the
 * caller's club comes from the path and must be theirs; refusals carry a
 * specific problem code; mutations are idempotent (a replay returns the same
 * state and version).
 */

export type SettlementDeps = {
  db: Database | null
  auth: Authenticator
  internalAuth?: InternalAuth
  now: () => Date
}

type SettlementRouteName = keyof typeof settlementRoutes

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown) {
  return reply(c, schema, json<z.input<S>>(value))
}

export function mountSettlementRoutes(app: Hono, deps: SettlementDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internalAuth: InternalAuth = deps.internalAuth ?? (() => null)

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

  async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new HttpProblem('bad_request', 'Body must be JSON')
    }
    return schema.parse(raw)
  }

  const r = settlementRoutes
  const handlers: Record<SettlementRouteName, (c: Context) => Promise<Response>> = {
    listObligations: async (c) => {
      const { ctx } = await club(c, r.listObligations)
      const q = r.listObligations.query.parse(c.req.query())
      return send(c, SettlementObligationList, {
        items: await listObligations(db(), ctx, q, deps.now()),
      })
    },
    getObligation: async (c) => {
      const { ctx, p } = await club(c, r.getObligation)
      return send(
        c,
        SettlementObligationView,
        await getObligation(db(), ctx, p.obligationId!, deps.now()),
      )
    },
    markObligationPaid: async (c) => {
      const { ctx, p } = await club(c, r.markObligationPaid)
      const input = await body(c, r.markObligationPaid.body)
      return send(
        c,
        SettlementObligationView,
        await markObligationPaid(db(), ctx, p.obligationId!, input, deps.now()),
      )
    },
    confirmObligationReceipt: async (c) => {
      const { ctx, p } = await club(c, r.confirmObligationReceipt)
      return send(
        c,
        SettlementObligationView,
        await confirmObligationReceipt(db(), ctx, p.obligationId!, deps.now()),
      )
    },
    openObligationDispute: async (c) => {
      const { ctx, p } = await club(c, r.openObligationDispute)
      const input = await body(c, r.openObligationDispute.body)
      return send(
        c,
        SettlementObligationView,
        await openObligationDispute(db(), ctx, p.obligationId!, input, deps.now()),
      )
    },
    resolveObligationDispute: async (c) => {
      const { ctx, p } = await club(c, r.resolveObligationDispute)
      const input = await body(c, r.resolveObligationDispute.body)
      return send(
        c,
        SettlementObligationView,
        await resolveObligationDispute(db(), ctx, p.obligationId!, input, deps.now()),
      )
    },
    writeOffObligation: async (c) => {
      const { ctx, p } = await club(c, r.writeOffObligation)
      return send(
        c,
        SettlementObligationView,
        await writeOffObligation(db(), ctx, p.obligationId!, deps.now()),
      )
    },
    proposeSettlementWaiver: async (c) => {
      const { ctx, p } = await club(c, r.proposeSettlementWaiver)
      const input = await body(c, r.proposeSettlementWaiver.body)
      return send(
        c,
        MatchView,
        await proposeSettlementWaiver(db(), ctx, p.matchId!, input, deps.now()),
      )
    },
    answerSettlementWaiver: async (c) => {
      const { ctx, p } = await club(c, r.answerSettlementWaiver)
      const input = await body(c, r.answerSettlementWaiver.body)
      return send(
        c,
        MatchView,
        await answerSettlementWaiver(db(), ctx, p.matchId!, input, deps.now()),
      )
    },
    listMatchEvents: async (c) => {
      const { ctx, p } = await club(c, r.listMatchEvents)
      return send(c, MatchEventList, { items: await listMatchEvents(db(), ctx, p.matchId!) })
    },
    operatorResolveObligation: async (c) => {
      const who = authorize(c, internalAuth, 'operator')
      const p = r.operatorResolveObligation.params.parse(c.req.param())
      const input = await body(c, r.operatorResolveObligation.body)
      const res = await operatorResolveObligation(
        db(),
        { kind: 'operator', id: who.id },
        p.obligationId,
        input.outcome,
        deps.now(),
      )
      return reply(c, r.operatorResolveObligation.responses[200].schema, res)
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [SettlementRouteName, (c: Context) => Promise<Response>]
  >) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
