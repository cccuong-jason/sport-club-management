import 'server-only'
import { DomainError } from '@scm/core'
import { getDb } from './db'
import { requireClub, requireSession, type Session } from './session'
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

/** Refusals by the game and match rules (`problemCode`) and the result code each shows. */
const PROBLEM_CODES: Record<string, ActionCode> = {
  game_not_open: 'gamesNotOpen',
  game_started: 'gamesStarted',
  game_not_started: 'gamesNotStarted',
  game_finished: 'gamesFinished',
  already_in_game: 'gamesAlreadyIn',
  not_in_game: 'gamesNotIn',
  no_offer: 'gamesNoOffer',
  offer_expired: 'gamesOfferExpired',
  not_organiser: 'forbidden',
  place_not_requested: 'conflict',
  place_not_live: 'conflict',
  place_not_confirmed: 'conflict',
  position_required: 'gamesPositionRequired',
  position_not_in_game: 'gamesPositionRequired',
  side_not_in_game: 'validationFailed',
  capacity_below_taken: 'gamesCapacityBelowTaken',
  sport_not_supported: 'gamesFormatNotSupported',
  format_not_supported: 'gamesFormatNotSupported',
  match_not_open: 'matchNotOpen',
  accept_window_closed: 'matchNotOpen',
  own_match: 'matchOwn',
  // A game action says it in its own words (`problems` in personAction).
  payment_account_required: 'matchPaymentAccountRequired',
  phone_verification_required: 'matchPhoneRequired',
}

/**
 * Runs a server action body as the signed-in person (games individual players join belong to
 * people, not clubs, ADR 0053) and turns domain errors into a result code.
 */
export async function personAction<T>(
  body: (db: Database, user: { userId: string }) => Promise<T>,
  codes: {
    success: ActionCode
    successValues?: (result: T) => ActionValues
    /** Codes for this action's refusals, over the shared ones. */
    problems?: Record<string, ActionCode>
  },
): Promise<ActionResult & { result?: T }> {
  const session = await requireSession()
  const db = await getDb()
  try {
    const result = await body(db, { userId: session.userId })
    return { success: true, code: codes.success, values: codes.successValues?.(result), result }
  } catch (err) {
    if (err instanceof DomainError) {
      const specific =
        'problemCode' in err && typeof err.problemCode === 'string'
          ? (codes.problems?.[err.problemCode] ?? PROBLEM_CODES[err.problemCode])
          : undefined
      return { success: false, code: specific ?? DEFAULT_CODES[err.code] }
    }
    if (err instanceof Error && err.name === 'ZodError') return fail('validationFailed')
    console.error('[action]', err)
    return { success: false, code: 'unexpected' }
  }
}

export function str(form: FormData, key: string): string {
  const v = form.get(key)
  return typeof v === 'string' ? v.trim() : ''
}
