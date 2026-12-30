import { DomainError } from '../domain/context'

/** Something that would be left without anybody in charge if this account went now (ADR 0069). */
export type AccountBlocker =
  /** The only active admin of a club with other members. */
  | { kind: 'only_admin'; clubId: string; clubName: string }
  /** The only member of a club that still has a match with, or open to, another club. */
  | { kind: 'club_match'; clubId: string; clubName: string; startsAt: Date }
  /** The host of a game that is not over. */
  | { kind: 'hosted_game'; gameId: string; venueName: string; startsAt: Date }

/** What deleting the account would do, counted from the person's own data. */
export type AccountDeletionPreview = {
  blockers: AccountBlocker[]
  /** Clubs with nobody else in them: hidden, and closed to new members. */
  closingClubs: { clubId: string; clubName: string }[]
  /** Places in games of others that have not started: given up. */
  upcomingPlaces: number
  /** Games they hosted that are over: they stay for the others, without a name. */
  pastHostedGames: number
  /** What clubs still expect from them, in VND, also clubs they have left. The record of it goes. */
  owed: number
  venueClaims: number
}

/** The account cannot go yet: `getAccountDeletionPreview` says why. */
export class AccountDeletionBlockedError extends DomainError {
  readonly problemCode = 'account_deletion_blocked'
  constructor() {
    super('conflict', 'Something still depends on this account')
    this.name = 'AccountDeletionBlockedError'
  }
}

/** A session of an account that has been deleted here (403). It never creates the account again. */
export class AccountDeletedError extends DomainError {
  readonly problemCode = 'account_deleted'
  constructor() {
    super('forbidden', 'This account has been deleted')
    this.name = 'AccountDeletedError'
  }
}
