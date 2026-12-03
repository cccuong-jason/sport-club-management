import { expect, test } from 'vitest'
import { HealthResponse, Problem } from '@scm/contract'
import { z } from 'zod'
import { createApp } from '../src/app'
import { HttpProblem, toProblem } from '../src/problem'
import { DomainError } from '@scm/core'

const app = createApp()

test('GET /health answers with a contract-valid body', async () => {
  const res = await app.request('/health')
  expect(res.status).toBe(200)
  expect(HealthResponse.safeParse(await res.json()).success).toBe(true)
})

test('unknown routes answer problem+json with a code', async () => {
  const res = await app.request('/nope')
  expect(res.status).toBe(404)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const body = Problem.parse(await res.json())
  expect(body.code).toBe('not_found')
  expect(body.instance).toBe('/nope')
})

test('GET /openapi.json serves the generated document', async () => {
  const res = await app.request('/openapi.json')
  const doc = (await res.json()) as { paths: Record<string, unknown> }
  expect(Object.keys(doc.paths)).toContain('/health')
})

test('toProblem maps validation, domain and unknown errors', () => {
  const zerr = z.object({ a: z.string() }).safeParse({}).error
  expect(toProblem(zerr).code).toBe('validation_failed')
  expect(toProblem(zerr).errors?.[0]?.path).toBe('a')
  expect(toProblem(new DomainError('forbidden', 'nope'))).toMatchObject({
    status: 403,
    code: 'forbidden',
    detail: 'nope',
  })
  expect(toProblem(new HttpProblem('conflict')).status).toBe(409)
  const internal = toProblem(new Error('db password is hunter2'))
  expect(internal).toMatchObject({ status: 500, code: 'internal' })
  expect(JSON.stringify(internal)).not.toContain('hunter2')
})
