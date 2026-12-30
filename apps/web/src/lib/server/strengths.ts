import 'server-only'
import type { OpenStrengthsList, StrengthSource, StrengthsToPick } from '@scm/contract'
import { DomainError, getGameStrengths, getMatchStrengths, listOpenStrengths } from '@scm/core'
import { cache } from 'react'
import { getDb } from './db'
import { activeClubs, playerCardRules } from './player'
import type { Session } from './session'

/** Games and matches the viewer can still choose strengths for now, `started` where they already did (ADR 0074). */
export const loadOpenStrengths = cache(
  async (session: Session): Promise<OpenStrengthsList['items']> => {
    const { items } = await listOpenStrengths(
      await getDb(),
      { userId: session.userId },
      new Date(),
      await playerCardRules(),
    )
    return items
  },
)

const orNull = async <T>(read: Promise<T>): Promise<T | null> => {
  try {
    return await read
  } catch (e) {
    if (e instanceof DomainError) return null
    throw e
  }
}

/**
 * Who the viewer may choose strengths for. A match is read for each of their clubs, with that club's
 * own context: the one they played for has people in it.
 */
export async function loadStrengths(
  session: Session,
  source: StrengthSource,
  id: string,
): Promise<{ clubId: string | null; view: StrengthsToPick } | null> {
  const [db, rules] = [await getDb(), await playerCardRules()]
  const now = new Date()
  if (source === 'game') {
    const view = await orNull(getGameStrengths(db, { userId: session.userId }, id, now, rules))
    return view && { clubId: null, view }
  }
  const found = await Promise.all(
    activeClubs(session).map(async ({ ctx }) => ({
      clubId: ctx.clubId,
      view: await orNull(getMatchStrengths(db, ctx, id, now, rules)),
    })),
  )
  const seen = found.flatMap(({ clubId, view }) => (view ? [{ clubId, view }] : []))
  return seen.find(({ view }) => view.people.length > 0) ?? seen[0] ?? null
}
