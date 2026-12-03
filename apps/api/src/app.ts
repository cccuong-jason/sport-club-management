import { Hono } from 'hono'
import { HealthResponse, buildOpenApiDocument, routes } from '@scm/contract'
import { HttpProblem, toProblem } from './problem'
import { reply } from './respond'
import { reportError } from './observability'

export const API_VERSION = '0.1.0'

export function createApp() {
  const app = new Hono()

  app.get(routes.health.path, (c) =>
    reply(c, HealthResponse, {
      status: 'ok',
      version: API_VERSION,
      time: new Date().toISOString(),
    }),
  )

  app.get('/openapi.json', (c) =>
    c.json(buildOpenApiDocument({ title: 'Sport Club Management API', version: API_VERSION })),
  )

  app.notFound(() => {
    throw new HttpProblem('not_found')
  })

  app.onError((err, c) => {
    const problem = toProblem(err, new URL(c.req.url).pathname)
    if (problem.status >= 500) reportError(err)
    return c.body(JSON.stringify(problem), problem.status as 500, {
      'content-type': 'application/problem+json',
    })
  })

  return app
}

export type App = ReturnType<typeof createApp>
