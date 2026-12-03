import type { ErrorCode, Problem } from '@scm/contract'
import { ZodError } from 'zod'

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  internal: 500,
}

const TITLE_BY_CODE: Record<ErrorCode, string> = {
  bad_request: 'Bad request',
  validation_failed: 'Validation failed',
  unauthenticated: 'Authentication required',
  forbidden: 'Forbidden',
  not_found: 'Not found',
  conflict: 'Conflict',
  internal: 'Internal server error',
}

/** Throw this from a handler to answer with application/problem+json. */
export class HttpProblem extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
    readonly errors?: Problem['errors'],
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
    return problemFor(err.code, { detail: err.detail, errors: err.errors, instance })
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
      return problemFor(code, { detail, instance })
    }
  }
  return problemFor('internal', { instance })
}
