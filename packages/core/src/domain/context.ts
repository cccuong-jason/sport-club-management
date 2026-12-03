/**
 * Who is acting, in which club. Every tenant-scoped operation takes one of
 * these; clubId is required by the type, never optional.
 */
export type ClubContext = {
  clubId: string
  userId: string
}

export class DomainError extends Error {
  constructor(
    readonly code: 'validation_failed' | 'forbidden' | 'not_found' | 'conflict',
    message: string,
  ) {
    super(message)
    this.name = 'DomainError'
  }
}
