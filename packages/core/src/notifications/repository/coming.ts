import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { gamePlaces, games } from '../../db/games-schema'
import { notifications } from '../../db/schema'

/**
 * Who a reminder of a game still holds for (ADR 0086): its host and the players with a confirmed
 * place. Nobody once the game is off or no longer starts at the time the reminder names.
 */
export async function comingTo(tx: Tx, gameId: string, startsAt: string): Promise<Set<string>> {
  const [g] = await tx
    .select({ organiserId: games.organiserId, status: games.status, startsAt: games.startsAt })
    .from(games)
    .where(eq(games.id, gameId))
  if (!g || (g.status !== 'open' && g.status !== 'locked')) return new Set()
  if (g.startsAt.getTime() !== new Date(startsAt).getTime()) return new Set()
  const places = await tx
    .select({ userId: gamePlaces.userId })
    .from(gamePlaces)
    .where(and(eq(gamePlaces.gameId, gameId), eq(gamePlaces.state, 'confirmed')))
  return new Set([g.organiserId, ...places.map((p) => p.userId)])
}

/**
 * Who was reminded of this game at this start before. A game that moved reminds them again of its new
 * start; one that moved back to a start they were told about does not.
 */
export async function alreadyReminded(
  tx: Tx,
  gameId: string,
  startsAt: string,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const rows = await tx
    .selectDistinct({ userId: notifications.recipientId })
    .from(notifications)
    .where(
      and(
        inArray(notifications.recipientId, userIds),
        isNull(notifications.clubId),
        eq(notifications.messageKey, 'gameStartingSoon'),
        sql`${notifications.params} ->> 'gameId' = ${gameId}`,
        // Both are the event's own ISO string (`gameParams` passes it on as it is).
        sql`${notifications.params} ->> 'startsAt' = ${startsAt}`,
      ),
    )
  return new Set(rows.map((r) => r.userId))
}
