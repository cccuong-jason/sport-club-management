import type { PlayerCardProblemCode } from '@scm/contract'
import { DomainError } from '../../domain/context'

const BASE: Record<PlayerCardProblemCode, DomainError['code']> = {
  profile_required: 'not_found',
  consent_required: 'conflict',
  player_not_rateable: 'forbidden',
  match_not_played: 'conflict',
  roster_window_closed: 'conflict',
  roster_already_confirmed: 'conflict',
  roster_not_submitted: 'conflict',
  roster_not_disputable: 'conflict',
  roster_version_changed: 'conflict',
  roster_too_small: 'conflict',
  roster_too_large: 'conflict',
  roster_player_not_member: 'conflict',
  roster_player_duplicate: 'conflict',
  roster_player_on_other_side: 'conflict',
  roster_not_supported: 'conflict',
  rosters_not_confirmed: 'conflict',
  not_a_confirmed_participant: 'forbidden',
  rating_window_closed: 'conflict',
  rating_cap_reached: 'conflict',
  cannot_rate_self: 'forbidden',
  report_window_closed: 'conflict',
  already_reported: 'conflict',
  report_not_open: 'conflict',
  cannot_report_own_player: 'forbidden',
  not_reported_club: 'forbidden',
  skill_not_of_sport: 'validation_failed',
  design_not_earned: 'forbidden',
}

/** The generic class (HTTP status) of each specific code. */
export const PLAYER_CARD_ERROR_CLASS = BASE

/**
 * A refusal by the player card rules. `code` is the generic class (HTTP status);
 * `problemCode` is the specific machine code clients switch on.
 */
export class PlayerCardError extends DomainError {
  constructor(
    readonly problemCode: PlayerCardProblemCode,
    message: string = problemCode,
  ) {
    super(BASE[problemCode], message)
    this.name = 'PlayerCardError'
  }
}
