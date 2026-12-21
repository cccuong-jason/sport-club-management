import type { MatchProblemCode } from '@scm/contract'
import { DomainError } from '../../domain/context'

const BASE: Record<MatchProblemCode, DomainError['code']> = {
  match_not_open: 'conflict',
  match_not_draft: 'conflict',
  match_not_confirmed: 'conflict',
  match_already_started: 'conflict',
  match_not_started: 'conflict',
  match_finished: 'conflict',
  accept_window_closed: 'conflict',
  own_match: 'conflict',
  not_a_participant: 'forbidden',
  not_host: 'forbidden',
  deposit_deadline_passed: 'conflict',
  deposit_not_pending: 'conflict',
  not_deposit_payee: 'forbidden',
  payment_account_required: 'conflict',
  result_already_proposed: 'conflict',
  no_result_to_confirm: 'conflict',
  cannot_confirm_own_result: 'forbidden',
  rating_window_closed: 'conflict',
  already_rated: 'conflict',
  checkin_window_closed: 'conflict',
  checkin_too_far: 'forbidden',
  checkin_inaccurate: 'validation_failed',
  already_checked_in: 'conflict',
  webhook_unauthorized: 'forbidden',
  invalid_transition: 'conflict',
  obligation_not_pending: 'conflict',
  obligation_not_disputed: 'conflict',
  not_obligation_debtor: 'forbidden',
  not_obligation_creditor: 'forbidden',
  dispute_reason_not_allowed: 'forbidden',
  resolution_not_allowed: 'forbidden',
  no_penalty_to_waive: 'conflict',
  waiver_already_proposed: 'conflict',
  no_waiver_to_answer: 'conflict',
  cannot_answer_own_waiver: 'forbidden',
  sport_not_supported: 'validation_failed',
  format_not_supported: 'validation_failed',
  pitch_type_mismatch: 'validation_failed',
  positions_not_supported: 'validation_failed',
  format_not_acceptable: 'conflict',
  dispute_not_open: 'conflict',
  dispute_already_decided: 'conflict',
  result_under_review: 'conflict',
  appeal_window_closed: 'conflict',
  appeal_not_allowed: 'conflict',
  decision_reason_not_allowed: 'validation_failed',
  phone_verification_required: 'forbidden',
}

/**
 * A refusal by the match rules. `code` is the generic class (HTTP status);
 * `problemCode` is the specific machine code clients switch on.
 */
export class MatchError extends DomainError {
  constructor(
    readonly problemCode: MatchProblemCode,
    message: string = problemCode,
  ) {
    super(BASE[problemCode], message)
    this.name = 'MatchError'
  }
}
