import 'server-only'
import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import {
  createConfigReader,
  getStaffRole,
  hasRole,
  isOpsPortalError,
  reportServiceEnv,
  type ConfigReader,
  type Database,
  type OpsActor,
  type OpsProblemCode,
  type StaffRole,
  type VenueActor,
} from '@scm/core'
import type { ActionCode, ActionResult, ActionValues } from '@/lib/action-result'
import { getDb } from './db'
import { getSession, type Session } from './session'

/*
 * The ops portal's gate (ADR 0044): a signed-in user with a staff_members row. Everyone else gets
 * a 404, so the portal does not reveal itself. Roles: viewer reads, operator acts on the crawl,
 * admin publishes config. Core checks the role again on every write.
 */

export type Staff = { session: Session; actor: OpsActor & { kind: 'staff' } }

export const getStaff = cache(async (): Promise<Staff | null> => {
  const session = await getSession()
  if (!session) return null
  const db = await getDb()
  const role = await getStaffRole(db, session.userId)
  if (!role) return null
  return { session, actor: { kind: 'staff', userId: session.userId, role } }
})

export async function requireStaff(min: StaffRole = 'viewer'): Promise<Staff> {
  const session = await getSession()
  if (!session) redirect('/')
  const staff = await getStaff()
  if (!staff || !hasRole(staff.actor.role, min)) notFound()
  return staff
}

/** The venue role's actor for reviews, named after the staff member (decidedBy, audit). */
export const venueActorOf = (s: Staff): VenueActor => ({
  kind: 'operator',
  id: `staff-${s.actor.userId}`,
})

let reader: ConfigReader | null = null
/** One config reader per server process (30 s cache). */
export async function opsConfig(): Promise<ConfigReader> {
  reader ??= createConfigReader(await getDb())
  return reader
}

let reported = false
/** Which secrets the web service has set (never their values), once per process. */
export async function reportWebEnv(db: Database): Promise<void> {
  if (reported) return
  reported = true
  await reportServiceEnv(db, 'web', process.env).catch(() => {
    reported = false
  })
}

const PROBLEM_CODES: Record<OpsProblemCode, ActionCode> = {
  forbidden: 'forbidden',
  unknown_config_module: 'notFound',
  config_invalid: 'opsConfigInvalid',
  config_unchanged: 'opsConfigUnchanged',
  config_version_conflict: 'opsConfigConflict',
  config_version_not_found: 'notFound',
  unknown_source: 'opsUnknownSource',
  unknown_area: 'opsUnknownArea',
  run_not_found: 'notFound',
  run_not_running: 'opsRunNotRunning',
  run_request_not_found: 'notFound',
  run_request_not_pending: 'opsRequestNotPending',
  frontier_entry_not_found: 'notFound',
  frontier_entry_leased: 'opsLeased',
  cell_not_found: 'notFound',
  cell_leased: 'opsLeased',
  snapshot_not_found: 'notFound',
  snapshot_store_unavailable: 'opsSnapshotStoreUnavailable',
  staff_user_not_found: 'notFound',
}

export type StaffActionResult<T = undefined> = ActionResult & { data?: T }

/**
 * Runs a portal server action: the caller must be staff with at least `min`; portal refusals
 * become `Actions.*` codes; domain errors of the venue reviews become the generic ones.
 */
export async function staffAction<T, D = undefined>(
  min: StaffRole,
  body: (db: Database, staff: Staff) => Promise<T>,
  codes: { success: ActionCode; values?: (r: T) => ActionValues; data?: (r: T) => D },
): Promise<StaffActionResult<D>> {
  const staff = await getStaff()
  if (!staff || !hasRole(staff.actor.role, min)) return { success: false, code: 'forbidden' }
  const db = await getDb()
  try {
    const r = await body(db, staff)
    return { success: true, code: codes.success, values: codes.values?.(r), data: codes.data?.(r) }
  } catch (err) {
    if (isOpsPortalError(err)) return { success: false, code: PROBLEM_CODES[err.problemCode] }
    // Prior proposals (ADR 0045): decided meanwhile, or the prior in force moved.
    const problem = (err as { problemCode?: unknown }).problemCode
    if (problem === 'proposal_not_pending') return { success: false, code: 'opsProposalNotPending' }
    if (problem === 'proposal_outdated') return { success: false, code: 'opsProposalOutdated' }
    const code = (err as { code?: unknown }).code
    if (code === 'not_found') return { success: false, code: 'notFound' }
    if (code === 'conflict') return { success: false, code: 'conflict' }
    if (code === 'validation_failed') return { success: false, code: 'validationFailed' }
    console.error('[ops action]', err)
    return { success: false, code: 'unexpected' }
  }
}
