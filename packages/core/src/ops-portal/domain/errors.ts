/*
 * Refusals of the ops portal (ADR 0044). `code` is the generic HTTP problem code (it decides the
 * status), `problemCode` the specific one clients and the web map to messages. Not a
 * DomainError: its code set stays closed (web actions map it exhaustively).
 */

export type OpsProblemCode =
  | 'forbidden'
  | 'unknown_config_module'
  | 'config_invalid'
  | 'config_unchanged'
  | 'config_version_conflict'
  | 'config_version_not_found'
  | 'unknown_source'
  | 'unknown_area'
  | 'run_not_found'
  | 'run_not_running'
  | 'run_request_not_found'
  | 'run_request_not_pending'
  | 'frontier_entry_not_found'
  | 'frontier_entry_leased'
  | 'cell_not_found'
  | 'cell_leased'
  | 'snapshot_not_found'
  | 'snapshot_store_unavailable'
  | 'staff_user_not_found'

const GENERIC: Record<
  OpsProblemCode,
  'forbidden' | 'not_found' | 'conflict' | 'validation_failed' | 'unavailable'
> = {
  forbidden: 'forbidden',
  unknown_config_module: 'not_found',
  config_invalid: 'validation_failed',
  config_unchanged: 'validation_failed',
  config_version_conflict: 'conflict',
  config_version_not_found: 'not_found',
  unknown_source: 'not_found',
  unknown_area: 'validation_failed',
  run_not_found: 'not_found',
  run_not_running: 'conflict',
  run_request_not_found: 'not_found',
  run_request_not_pending: 'conflict',
  frontier_entry_not_found: 'not_found',
  frontier_entry_leased: 'conflict',
  cell_not_found: 'not_found',
  cell_leased: 'conflict',
  snapshot_not_found: 'not_found',
  snapshot_store_unavailable: 'unavailable',
  staff_user_not_found: 'not_found',
}

export type OpsIssue = { path: string; code: string; params: Record<string, string | number> }

export class OpsPortalError extends Error {
  readonly code: (typeof GENERIC)[OpsProblemCode]
  constructor(
    readonly problemCode: OpsProblemCode,
    /** Field errors of a refused config document. */
    readonly issues: readonly OpsIssue[] = [],
  ) {
    super(problemCode)
    this.name = 'OpsPortalError'
    this.code = GENERIC[problemCode]
  }
}

export const isOpsPortalError = (e: unknown): e is OpsPortalError => e instanceof OpsPortalError
