import 'server-only'
import type { NextRequest } from 'next/server'
import {
  MEETING_LIMIT,
  pgRateLimiter,
  ROUTE_LIMIT,
  valhallaRouter,
  type Router,
  type TravelTimes,
} from '@scm/core'
import { getDb } from './db'
import { problem } from './push-routes'
import { getSession } from './session'

/*
 * The map's own endpoints (ADR 0067): areas and the way to a pitch. Open to everybody like the
 * venue pages, so every caller has a budget: a person's own, else the address's.
 */

const BUDGETS = {
  areas: { scope: 'web:map-areas', limit: 120, windowMs: 60_000 },
  route: { scope: 'web:map-route', ...ROUTE_LIMIT },
  meeting: { scope: 'web:map-meeting', ...MEETING_LIMIT },
} as const

/** Who asks, or the 429 to answer with. */
export async function publicCaller(req: NextRequest, budget: keyof typeof BUDGETS) {
  const session = await getSession()
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  const now = Date.now()
  const d = await pgRateLimiter(await getDb(), BUDGETS[budget]).take(
    session ? `user:${session.userId}` : `ip:${ip}`,
    now,
  )
  if (d.allowed) return { session, refused: null }
  const refused = problem(429, 'rate_limited')
  refused.headers.set('retry-after', String(Math.max(1, Math.ceil(d.resetMs / 1000))))
  return { session, refused }
}

/** Our own router, or null on a server without one: the app then keeps its map links. */
export const getRouter = (): (Router & TravelTimes) | null =>
  process.env.ROUTER_URL ? valhallaRouter({ url: process.env.ROUTER_URL }) : null
