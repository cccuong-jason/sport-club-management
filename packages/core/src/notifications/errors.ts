import type { NotificationErrorCode } from '@scm/contract'
import { DomainError } from '../domain/context'

const BASE: Record<NotificationErrorCode, DomainError['code']> = {
  preferences_version_conflict: 'conflict',
  not_following: 'not_found',
  no_push_subscription: 'conflict',
}

/** A refusal by the notifications domain; `problemCode` is the specific machine code. */
export class NotificationError extends DomainError {
  constructor(
    readonly problemCode: NotificationErrorCode,
    message: string = problemCode,
  ) {
    super(BASE[problemCode], message)
    this.name = 'NotificationError'
  }
}
