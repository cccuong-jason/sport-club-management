import 'server-only'
import { DomainError } from '@scm/core'
import { getDb } from './db'
import { requireClub, type Session } from './session'
import type { ClubContext, Database } from '@scm/core'
import type { ActionCode, ActionResult, ActionValues } from '@/lib/action-result'

export type { ActionCode, ActionResult, ActionValues } from '@/lib/action-result'

const DEFAULT_CODES: Record<DomainError['code'], ActionCode> = {
  validation_failed: 'validationFailed',
  forbidden: 'forbidden',
  not_found: 'notFound',
  conflict: 'conflict',
}

/** A result for a check that fails before any domain call. */
export function fail(code: ActionCode, values?: ActionValues): ActionResult {
  return { success: false, code, values }
}

function clubContext(session: Session, clubId: string): ClubContext | null {
  const m = session.memberships.find((x) => x.clubId === clubId && x.status === 'active')
  return m ? { clubId: m.clubId, userId: session.userId, role: m.role } : null
}

/**
 * Runs a server action body for the active club (or `clubId`) and turns domain errors into a
 * result code. The client renders the code from the messages files in the
 * reader's locale. Unexpected errors are logged and answered generically.
 */
export async function clubAction<T>(
  body: (db: Database, ctx: ClubContext) => Promise<T>,
  codes: {
    success: ActionCode
    /** Values for the success message, from the body's return value. */
    successValues?: (result: T) => ActionValues
  } & Partial<Record<DomainError['code'], ActionCode>>,
  /** Acts in this club instead of the active one; the caller must be an active member there. */
  clubId?: string,
): Promise<ActionResult> {
  const { ctx: active, session } = await requireClub()
  const ctx = clubId === undefined ? active : clubContext(session, clubId)
  if (!ctx) return fail('notFound')
  const db = await getDb()
  try {
    const result = await body(db, ctx)
    return { success: true, code: codes.success, values: codes.successValues?.(result) }
  } catch (err) {
    if (err instanceof DomainError) {
      return { success: false, code: codes[err.code] ?? DEFAULT_CODES[err.code] }
    }
    console.error('[action]', err)
    return { success: false, code: 'unexpected' }
  }
}

export function str(form: FormData, key: string): string {
  const v = form.get(key)
  return typeof v === 'string' ? v.trim() : ''
}
