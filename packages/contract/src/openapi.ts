import { z } from 'zod'
import { routes, type RouteDef } from './routes'

type JsonSchema = Record<string, unknown>

function schemaOf(t: z.ZodType): JsonSchema {
  return z.toJSONSchema(t, { target: 'openapi-3.0', unrepresentable: 'any' }) as JsonSchema
}

function parametersOf(obj: z.ZodObject | undefined, location: 'path' | 'query') {
  if (!obj) return []
  return Object.entries(obj.shape).map(([name, t]) => ({
    name,
    in: location,
    required: location === 'path' ? true : !(t as z.ZodType).safeParse(undefined).success,
    schema: schemaOf(t as z.ZodType),
  }))
}

export function buildOpenApiDocument(info: { title: string; version: string }) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const r of Object.values(routes) as RouteDef[]) {
    const op: Record<string, unknown> = {
      operationId: r.operationId,
      summary: r.summary,
      tags: r.tags,
      parameters: [...parametersOf(r.params, 'path'), ...parametersOf(r.query, 'query')],
      responses: Object.fromEntries(
        Object.entries(r.responses).map(([status, res]) => [
          status,
          {
            description: res.description,
            ...(res.schema
              ? {
                  content: {
                    [Number(status) >= 400 ? 'application/problem+json' : 'application/json']: {
                      schema: schemaOf(res.schema),
                    },
                  },
                }
              : {}),
          },
        ]),
      ),
    }
    if (r.body) {
      op.requestBody = {
        // A body schema with a default (e.g. the cancel reason) may be omitted.
        required: !r.body.safeParse(undefined).success,
        content: { 'application/json': { schema: schemaOf(r.body) } },
      }
    }
    if (r.auth === 'user') op.security = [{ bearerAuth: [] }]
    if (r.auth === 'service' || r.auth === 'operator') {
      op.security = [{ internalToken: [] }]
      op['x-required-role'] = r.auth
    }
    if (r.auth === 'staff') {
      op.security = [{ bearerAuth: [] }, { internalToken: [] }]
      op['x-required-role'] = `staff:${r.staffRole ?? 'viewer'}`
    }
    paths[r.path] = { ...(paths[r.path] ?? {}), [r.method]: op }
  }
  return {
    openapi: '3.0.3',
    info,
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        internalToken: {
          type: 'http',
          scheme: 'bearer',
          description: 'Internal service or operator token (apps/api env)',
        },
      },
    },
  }
}
