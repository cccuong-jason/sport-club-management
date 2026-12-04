import { Problem } from './common'
import { JobsHealthResponse, JobStatusList, JobStatusQuery } from './ops'
import type { RouteDef } from './routes'

/* Operations routes (ADR 0031): job status for operators, a coarse health for monitors. */

const problem = (description: string) => ({ description, schema: Problem })

export const opsRoutes = {
  jobsHealth: {
    method: 'get',
    path: '/health/jobs',
    operationId: 'jobsHealth',
    summary: 'Whether every enabled periodic job ran on time (503 when degraded)',
    tags: ['system'],
    auth: 'none',
    responses: {
      200: { description: 'Every enabled job is on time', schema: JobsHealthResponse },
      500: problem('Unexpected error'),
      503: { description: 'A job is late or failing', schema: JobsHealthResponse },
    },
  },
  listJobs: {
    method: 'get',
    path: '/internal/jobs',
    operationId: 'listJobs',
    summary: 'Periodic jobs: config, lease, last run, recent runs and health',
    tags: ['internal'],
    auth: 'operator',
    query: JobStatusQuery,
    responses: {
      200: { description: 'Every known job', schema: JobStatusList },
      400: problem('Validation failed (`validation_failed`)'),
      401: problem('No valid internal token (`unauthenticated`)'),
      403: problem('Operator role required (`forbidden`)'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
