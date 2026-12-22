import { Problem } from './common'
import type { RouteDef } from './routes'
import { ScheduleQuery, ScheduleResponse } from './schedule'

const problem = (description: string) => ({ description, schema: Problem })

export const scheduleRoutes = {
  getMySchedule: {
    method: 'get',
    path: '/v1/me/schedule',
    operationId: 'getMySchedule',
    summary: "The caller's own club matches and games in a date range (default: the next 7 days)",
    tags: ['me', 'matches', 'games'],
    auth: 'user',
    query: ScheduleQuery,
    responses: {
      200: {
        description: 'Items by start time, cancelled ones included',
        schema: ScheduleResponse,
      },
      400: problem('Bad range: `to` not after `from`, or over 31 days (`validation_failed`)'),
      401: problem('Not signed in (`unauthenticated`)'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
