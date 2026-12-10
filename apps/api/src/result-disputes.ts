import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import {
  ResultDisputeList,
  ResultDisputeOperatorView,
  ResultDisputeView,
  resultDisputeRoutes,
} from '@scm/contract'
import {
  appealResultDispute,
  decideResultDispute,
  getResultDispute,
  getResultDisputeForOperator,
  listResultDisputes,
  resolveClubContext,
  type ClubContext,
  type ConfigReader,
  type Database,
  type ResultDisputeConfig,
} from '@scm/core'
import type { Authenticator, Caller } from './auth'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Disputed match results (ADR 0041). Clubs read their match's dispute and appeal a first
 * decision; operators (internal operator tokens) work the queue and decide. Refusals carry
 * the specific match problem codes; replays answer the same state and version.
 */

export type ResultDisputeDeps = {
  db: Database | null
  auth: Authenticator
  internalAuth?: InternalAuth
  now: () => Date
  /** Fixed config (tests); otherwise read live from the config store (ADR 0044). */
  resultDisputeConfig?: ResultDisputeConfig
  config?: ConfigReader
}

type RouteName = keyof typeof resultDisputeRoutes

const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T
const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

function send<S extends z.ZodType>(c: Context, schema: S, value: unknown) {
  return reply(c, schema, json<z.input<S>>(value))
}

export function mountResultDisputeRoutes(app: Hono, deps: ResultDisputeDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internalAuth: InternalAuth = deps.internalAuth ?? (() => null)
  const disputeConfig = async (): Promise<ResultDisputeConfig | undefined> =>
    deps.resultDisputeConfig ?? (await deps.config?.get('result_disputes'))

  async function caller(c: Context): Promise<Caller> {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    return who
  }

  async function club(
    c: Context,
    route: { params: z.ZodObject },
  ): Promise<{ ctx: ClubContext; p: Record<string, string> }> {
    const who = await caller(c)
    const p = route.params.parse(c.req.param()) as Record<string, string>
    const { ctx } = await resolveClubContext(db(), who, p.clubId)
    if (!ctx || ctx.clubId !== p.clubId) throw new HttpProblem('not_found')
    return { ctx, p }
  }

  function operator(c: Context) {
    const who = authorize(c, internalAuth, 'operator')
    return { kind: 'operator' as const, id: who.id }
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

  const r = resultDisputeRoutes
  const handlers: Record<RouteName, (c: Context) => Promise<Response>> = {
    getResultDispute: async (c) => {
      const { ctx, p } = await club(c, r.getResultDispute)
      return send(c, ResultDisputeView, await getResultDispute(db(), ctx, p.matchId!, deps.now()))
    },
    appealResultDispute: async (c) => {
      const { ctx, p } = await club(c, r.appealResultDispute)
      const input = await body(c, r.appealResultDispute.body)
      return send(
        c,
        ResultDisputeView,
        await appealResultDispute(db(), ctx, p.matchId!, input, deps.now(), await disputeConfig()),
      )
    },
    listResultDisputes: async (c) => {
      const who = operator(c)
      const q = r.listResultDisputes.query.parse(c.req.query())
      return send(c, ResultDisputeList, { items: await listResultDisputes(db(), who, q) })
    },
    getResultDisputeForOperator: async (c) => {
      const who = operator(c)
      const p = r.getResultDisputeForOperator.params.parse(c.req.param())
      return send(
        c,
        ResultDisputeOperatorView,
        await getResultDisputeForOperator(db(), who, p.disputeId, deps.now()),
      )
    },
    decideResultDispute: async (c) => {
      const who = operator(c)
      const p = r.decideResultDispute.params.parse(c.req.param())
      const input = await body(c, r.decideResultDispute.body)
      return send(
        c,
        ResultDisputeOperatorView,
        await decideResultDispute(db(), who, p.disputeId, input, deps.now(), await disputeConfig()),
      )
    },
  }

  for (const [name, handler] of Object.entries(handlers) as Array<
    [RouteName, (c: Context) => Promise<Response>]
  >) {
    const route = r[name]
    app.on(route.method.toUpperCase(), honoPath(route.path), handler)
  }
}
