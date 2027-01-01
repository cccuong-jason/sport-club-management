import { DomainError, type ClubContext } from '../domain/context'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id)

/** Ids from clients are untrusted; a malformed id is simply "not found". */
export function assertId(id: unknown, what = 'Resource'): string {
  if (!isUuid(id)) throw notFound(what)
  return id
}

export function notFound(what = 'Resource') {
  return new DomainError('not_found', `${what} not found`)
}

export function requireAdmin(ctx: ClubContext) {
  if (ctx.role !== 'admin') throw new DomainError('forbidden', 'Club admin role required')
}

export function assertVnd(amount: unknown): number {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new DomainError('validation_failed', 'Amount must be a positive whole number of VND')
  }
  return amount
}

/** Today's date (YYYY-MM-DD) in Vietnam time, for ledger dates. */
export function todayInVietnam(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now)
}
