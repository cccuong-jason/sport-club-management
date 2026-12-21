import type { GameProblemCode } from '@scm/contract'
import { DomainError } from '../../domain/context'

const BASE: Record<GameProblemCode, DomainError['code']> = {
  game_not_open: 'conflict',
  game_started: 'conflict',
  game_not_started: 'conflict',
  game_finished: 'conflict',
  already_in_game: 'conflict',
  not_in_game: 'conflict',
  no_offer: 'conflict',
  offer_expired: 'conflict',
  not_organiser: 'forbidden',
  place_not_requested: 'conflict',
  place_not_live: 'conflict',
  place_not_confirmed: 'conflict',
  position_required: 'validation_failed',
  position_not_in_game: 'validation_failed',
  side_not_in_game: 'validation_failed',
  capacity_below_taken: 'conflict',
  payment_account_required: 'conflict',
  sport_not_supported: 'validation_failed',
  format_not_supported: 'validation_failed',
  webhook_unauthorized: 'forbidden',
}

/**
 * A refusal by the game rules. `code` is the generic class (HTTP status); `problemCode` is the
 * specific machine code clients switch on.
 */
export class GameError extends DomainError {
  constructor(
    readonly problemCode: GameProblemCode,
    message: string = problemCode,
  ) {
    super(BASE[problemCode], message)
    this.name = 'GameError'
  }
}
