import { createHash, timingSafeEqual } from 'node:crypto'
import type { VenueActor } from '@scm/core'
import type { Context } from 'hono'
import { HttpProblem } from './problem'

/** Who called an internal endpoint. Same shape as core's VenueActor. */
export type InternalPrincipal = VenueActor

/** Resolves a bearer token to a principal, or null. */
export type InternalAuth = (token: string) => InternalPrincipal | null

/** Shorter tokens are ignored: they are guessable. */
export const MIN_TOKEN_LENGTH = 32

const digest = (s: string) => createHash('sha256').update(s).digest()

/**
 * Builds the token check from a list of known tokens. Tokens are compared as SHA-256
 * digests in constant time; only digests are kept in memory after startup.
 */
export function internalAuthFromTokens(
  entries: readonly { token: string; principal: InternalPrincipal }[],
): InternalAuth {
  const known = entries
    .filter((e) => e.token.length >= MIN_TOKEN_LENGTH)
    .map((e) => ({ digest: digest(e.token), principal: e.principal }))
  return (token) => {
    const d = digest(token)
    let found: InternalPrincipal | null = null
    for (const k of known) if (timingSafeEqual(k.digest, d)) found = k.principal
    return found
  }
}

/**
 * Reads internal tokens from the environment:
 * - INTERNAL_SERVICE_TOKEN: the crawler/ingest service (role `service`).
 * - INTERNAL_OPERATOR_TOKENS: comma-separated `operatorId:token` pairs (role `operator`).
 * Without them every internal endpoint answers 401 (fail closed). Values are never logged.
 */
export function internalAuthFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const entries: { token: string; principal: InternalPrincipal }[] = []
  const ignored: string[] = []
  const service = env.INTERNAL_SERVICE_TOKEN?.trim()
  if (service) {
    if (service.length >= MIN_TOKEN_LENGTH) {
      entries.push({ token: service, principal: { kind: 'service', id: 'ingest' } })
    } else ignored.push('INTERNAL_SERVICE_TOKEN')
  }
  for (const pair of (env.INTERNAL_OPERATOR_TOKENS ?? '').split(',')) {
    const at = pair.indexOf(':')
    if (at <= 0) continue
    const id = pair.slice(0, at).trim()
    const token = pair.slice(at + 1).trim()
    if (!/^[a-z0-9._-]{1,64}$/i.test(id) || token.length < MIN_TOKEN_LENGTH) {
      ignored.push(`INTERNAL_OPERATOR_TOKENS entry ${entries.length + ignored.length + 1}`)
      continue
    }
    entries.push({ token, principal: { kind: 'operator', id } })
  }
  return { auth: internalAuthFromTokens(entries), configured: entries.length, ignored }
}

/**
 * The caller of an internal endpoint, which must hold a bearer token of `role`.
 * 401 `unauthenticated` without a known token, 403 `forbidden` for another role.
 */
export function authorize(
  c: Context,
  auth: InternalAuth,
  role: InternalPrincipal['kind'],
): InternalPrincipal {
  const header = c.req.header('authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  const principal = match ? auth(match[1]!) : null
  if (!principal) throw new HttpProblem('unauthenticated', 'A valid internal token is required')
  if (principal.kind !== role) {
    throw new HttpProblem('forbidden', `This endpoint requires the ${role} role`)
  }
  return principal
}
