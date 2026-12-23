import type { GamePublic } from '@scm/contract'
import { givenName } from './format'

/*
 * What a visitor without an account sees of a game (the landing page is public and indexed), and
 * where its buttons lead. Pure, so it is tested without a database.
 */

/** Eight digits or more in a row, spaced or not: a phone or an account number. */
const LONG_NUMBER = /\d(?:[\s.-]?\d){7,}/

/** The organiser by given name only, and no note that carries a phone number. */
export function forVisitor(game: GamePublic): GamePublic {
  return {
    ...game,
    organiserName: givenName(game.organiserName),
    note: game.note && LONG_NUMBER.test(game.note) ? null : game.note,
  }
}

/** Sign-up, then on to the page the visitor asked for (Clerk reads `redirect_url`). */
export const signUpHref = (locale: string, path: string) =>
  `/${locale}/sign-up?redirect_url=${encodeURIComponent(`/${locale}${path}`)}`
