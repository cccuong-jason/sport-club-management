import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { gamePlaces, games } from '../../db/games-schema'
import { enqueueStats } from '../../player-card/repository/stats'
import { GAME_RULES } from '../domain/rules'
import { lockGame, logGameEvent, moveCounters, moveUpWaitlist, publishGameEvent } from './games'
import { withGameSystem } from './tx'

const HOUR_MS = 3_600_000

export type GameSweepResult = {
  /** Move-up offers that passed their confirm deadline. */
  lapsed: number
  /** Players offered a place (after a lapse). */
  movedUp: number
  /** Payment reminders sent. */
  reminded: number
  /** Games whose host and players were reminded that they start soon. */
  startingSoon: number
  /** Games marked played. */
  played: number
}

/**
 * The game sweep (job `game_sweep`, every minute; ADR 0053). Idempotent: each step re-reads the
 * state under the game's row lock, so a second run (or a concurrent one) changes nothing.
 *
 * 1. Offers past their confirm deadline lapse; the place passes to the next in line.
 * 2. Unpaid confirmed players of a priced game are reminded once, 24 h before kick-off.
 * 3. The host and the confirmed players are reminded of the game at its `reminder_at` (ADR 0086).
 *    Who took their place after that moment is not.
 * 4. Open or locked games that have ended become played; their confirmed players' records
 *    (ADR 0039) are recomputed.
 */
export async function runGameSweep(
  db: Database,
  opts: { now?: Date; limit?: number } = {},
): Promise<GameSweepResult> {
  const now = opts.now ?? new Date()
  const limit = opts.limit ?? 200
  const out: GameSweepResult = { lapsed: 0, movedUp: 0, reminded: 0, startingSoon: 0, played: 0 }

  // 1. Lapsed offers, one transaction per game.
  const expired = await withGameSystem(db, (tx) =>
    tx
      .selectDistinct({ gameId: gamePlaces.gameId })
      .from(gamePlaces)
      .where(and(eq(gamePlaces.state, 'offered'), lte(gamePlaces.offerExpiresAt, now)))
      .limit(limit),
  )
  for (const { gameId } of expired) {
    await withGameSystem(db, async (tx) => {
      const g = await lockGame(tx, gameId)
      if (!g) return
      const offers = await tx
        .select()
        .from(gamePlaces)
        .where(
          and(
            eq(gamePlaces.gameId, g.id),
            eq(gamePlaces.state, 'offered'),
            lte(gamePlaces.offerExpiresAt, now),
          ),
        )
        .orderBy(asc(gamePlaces.offerExpiresAt), asc(gamePlaces.id))
        .for('update')
      for (const p of offers) {
        await tx
          .update(gamePlaces)
          .set({ state: 'lapsed', endedAt: now, offerExpiresAt: null })
          .where(eq(gamePlaces.id, p.id))
        await moveCounters(tx, g, p.slot, 'offered', 'lapsed')
        await logGameEvent(tx, g, {
          kind: 'lapsed',
          actor: 'system',
          actorUserId: null,
          at: now,
          place: p,
        })
        out.lapsed++
      }
      out.movedUp += await moveUpWaitlist(tx, g, now, { kind: 'system', userId: null })
    })
  }

  // 2. Payment reminders.
  const due = await withGameSystem(db, (tx) =>
    tx
      .select({ id: gamePlaces.id, gameId: gamePlaces.gameId })
      .from(gamePlaces)
      .innerJoin(games, eq(games.id, gamePlaces.gameId))
      .where(
        and(
          eq(gamePlaces.state, 'confirmed'),
          gt(gamePlaces.amountDue, 0),
          isNull(gamePlaces.paidAt),
          isNull(gamePlaces.remindedAt),
          inArray(games.status, ['open', 'locked']),
          gt(games.startsAt, now),
          lte(
            games.startsAt,
            new Date(now.getTime() + GAME_RULES.paymentReminderBeforeHours * HOUR_MS),
          ),
        ),
      )
      .orderBy(asc(games.startsAt), asc(gamePlaces.id))
      .limit(limit),
  )
  for (const d of due) {
    await withGameSystem(db, async (tx) => {
      const g = await lockGame(tx, d.gameId)
      if (!g) return
      const [p] = await tx
        .update(gamePlaces)
        .set({ remindedAt: now })
        .where(
          and(
            eq(gamePlaces.id, d.id),
            eq(gamePlaces.state, 'confirmed'),
            isNull(gamePlaces.paidAt),
            isNull(gamePlaces.remindedAt),
          ),
        )
        .returning()
      if (!p || !p.paymentRef) return
      await publishGameEvent(
        tx,
        g,
        'game.payment_reminder',
        { placeId: p.id, amount: p.amountDue, paymentRef: p.paymentRef },
        [p.userId],
        `game.payment_reminder:${p.id}`,
        now,
        null,
      )
      out.reminded++
    })
  }

  // 3. Reminders before the start.
  const starting = await withGameSystem(db, (tx) =>
    tx
      .select({ id: games.id })
      .from(games)
      .where(
        and(
          lte(games.reminderAt, now),
          inArray(games.status, ['open', 'locked']),
          gt(games.startsAt, now),
        ),
      )
      .orderBy(asc(games.reminderAt), asc(games.id))
      .limit(limit),
  )
  for (const { id } of starting) {
    await withGameSystem(db, async (tx) => {
      const g = await lockGame(tx, id)
      if (!g?.reminderAt || g.reminderAt > now || g.startsAt <= now) return
      if (g.status !== 'open' && g.status !== 'locked') return
      const players = await tx
        .select({ userId: gamePlaces.userId })
        .from(gamePlaces)
        .where(
          and(
            eq(gamePlaces.gameId, g.id),
            eq(gamePlaces.state, 'confirmed'),
            lte(gamePlaces.confirmedAt, g.reminderAt),
          ),
        )
      await tx.update(games).set({ reminderAt: null }).where(eq(games.id, g.id))
      await publishGameEvent(
        tx,
        g,
        'game.starting_soon',
        {},
        [g.organiserId, ...players.map((p) => p.userId)],
        `game.starting_soon:${g.id}:${g.startsAt.getTime()}`,
        now,
        null,
      )
      out.startingSoon++
    })
  }

  // 4. Played.
  const ended = await withGameSystem(db, (tx) =>
    tx
      .select({ id: games.id })
      .from(games)
      .where(and(inArray(games.status, ['open', 'locked']), lte(games.endsAt, now)))
      .orderBy(asc(games.endsAt), asc(games.id))
      .limit(limit),
  )
  for (const { id } of ended) {
    await withGameSystem(db, async (tx) => {
      const g = await lockGame(tx, id)
      if (!g || (g.status !== 'open' && g.status !== 'locked') || g.endsAt > now) return
      const [row] = await tx
        .update(games)
        .set({ status: 'played', playedAt: now })
        .where(eq(games.id, g.id))
        .returning()
      await logGameEvent(tx, row!, { kind: 'played', actor: 'system', actorUserId: null, at: now })
      const players = await tx
        .select({ userId: gamePlaces.userId })
        .from(gamePlaces)
        .where(
          and(
            eq(gamePlaces.gameId, g.id),
            eq(gamePlaces.isOrganiser, false),
            or(inArray(gamePlaces.state, ['confirmed', 'no_show']), eq(gamePlaces.late, true)),
          ),
        )
      await enqueueStats(
        tx,
        'player',
        players.map((p) => p.userId),
      )
      out.played++
    })
  }
  return out
}
