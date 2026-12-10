import type { ErrorCode, Problem } from '@scm/contract'
import { ZodError } from 'zod'

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_many_requests: 429,
  internal: 500,
  unavailable: 503,
}

const TITLE_BY_CODE: Record<ErrorCode, string> = {
  bad_request: 'Bad request',
  validation_failed: 'Validation failed',
  unauthenticated: 'Authentication required',
  forbidden: 'Forbidden',
  not_found: 'Not found',
  conflict: 'Conflict',
  too_many_requests: 'Too many requests',
  internal: 'Internal server error',
  unavailable: 'Service unavailable',
}

/**
 * Throw this from a handler to answer with application/problem+json.
 * `problemCode` replaces the generic code in the body with a specific one
 * (e.g. `webhook_unauthorized`) while `code` still decides the status.
 */
export class HttpProblem extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
    readonly errors?: Problem['errors'],
    readonly problemCode?: string,
  ) {
    super(detail ?? TITLE_BY_CODE[code])
    this.name = 'HttpProblem'
  }
}

export function problemFor(code: ErrorCode, extra: Partial<Problem> = {}): Problem {
  return {
    type: 'about:blank',
    title: TITLE_BY_CODE[code],
    status: STATUS_BY_CODE[code],
    code,
    ...extra,
  }
}

export function toProblem(err: unknown, instance?: string): Problem {
  if (err instanceof HttpProblem) {
    return problemFor(err.code, {
      detail: err.detail,
      errors: err.errors,
      instance,
      ...(err.problemCode ? { code: err.problemCode } : {}),
    })
  }
  if (err instanceof ZodError) {
    return problemFor('validation_failed', {
      instance,
      errors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    })
  }
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    const code = err.code as ErrorCode
    if (code in STATUS_BY_CODE && code !== 'internal') {
      const detail = err instanceof Error ? err.message : undefined
      // Domain errors may carry a specific machine code (e.g. MatchError: `match_not_open`).
      const specific =
        'problemCode' in err && typeof err.problemCode === 'string' ? { code: err.problemCode } : {}
      // Field issues with codes (a refused config document, ADR 0044).
      const issues = 'issues' in err && Array.isArray(err.issues) ? fieldIssues(err.issues) : []
      return problemFor(code, {
        detail,
        instance,
        ...specific,
        ...(issues.length > 0 ? { errors: issues } : {}),
      })
    }
  }
  return problemFor('internal', { instance })
}

function fieldIssues(issues: unknown[]): NonNullable<Problem['errors']> {
  const out: NonNullable<Problem['errors']> = []
  for (const i of issues) {
    if (!i || typeof i !== 'object') continue
    const { path, code, params } = i as { path?: unknown; code?: unknown; params?: unknown }
    if (typeof path !== 'string' || typeof code !== 'string') continue
    const p: Record<string, string | number> = {}
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        if (typeof v === 'string' || typeof v === 'number') p[k] = v
      }
    }
    out.push({ path, message: code, code, params: p })
  }
  return out
}
