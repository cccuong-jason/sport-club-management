import type { z } from 'zod'
import { Problem } from './common'
import { HealthResponse } from './health'

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

export type RouteDef = {
  method: HttpMethod
  /** OpenAPI path template, e.g. /v1/clubs/{clubId}/events */
  path: string
  operationId: string
  summary: string
  tags: string[]
  auth: 'none' | 'user'
  params?: z.ZodObject
  query?: z.ZodObject
  body?: z.ZodType
  responses: Record<number, { description: string; schema?: z.ZodType }>
}

const problemResponses = {
  400: { description: 'Validation failed', schema: Problem },
  500: { description: 'Unexpected error', schema: Problem },
} as const

/**
 * The single list of HTTP routes the API exposes. apps/api mounts handlers by
 * operationId; the OpenAPI document is generated from this list.
 */
export const routes = {
  health: {
    method: 'get',
    path: '/health',
    operationId: 'health',
    summary: 'Liveness probe',
    tags: ['system'],
    auth: 'none',
    responses: {
      200: { description: 'Service is up', schema: HealthResponse },
      500: problemResponses[500],
    },
  },
} satisfies Record<string, RouteDef>

export type RouteName = keyof typeof routes
