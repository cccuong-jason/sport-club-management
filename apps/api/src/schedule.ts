import type { Hono } from 'hono'
import { ScheduleQuery, ScheduleResponse, scheduleRoutes } from '@scm/contract'
import { getMySchedule, type Database } from '@scm/core'
import type { Authenticator } from './auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/* The caller's own schedule for Home (ADR 0057): club matches and games, by start time. */

export type ScheduleDeps = { db: Database | null; auth: Authenticator; now: () => Date }

export function mountScheduleRoutes(app: Hono, deps: ScheduleDeps) {
  app.get(scheduleRoutes.getMySchedule.path, async (c) => {
    const who = await deps.auth.authenticate(c.req.header('authorization'))
    if (!who) throw new HttpProblem('unauthenticated')
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    const q = ScheduleQuery.parse(c.req.query())
    const schedule = await getMySchedule(deps.db, { userId: who.userId }, q, deps.now())
    c.header('cache-control', 'no-store')
    return reply(c, ScheduleResponse, schedule)
  })
}
