import { DomainError } from './context'

/** The email of an identity belongs to a user linked to another Clerk account (409). */
export class IdentityConflictError extends DomainError {
  readonly problemCode = 'identity_email_conflict'
  constructor() {
    super('conflict', 'This email is linked to another account')
    this.name = 'IdentityConflictError'
  }
}
