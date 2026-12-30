import {
  PLAYER_SPORTS_MAX,
  CardSport,
  SportPositionInput,
  type PlayerSportsView,
} from '@scm/contract'
import { and, eq } from 'drizzle-orm'
import { withUser, type Database, type Tx } from '../db/client'
import { playerProfiles } from '../db/player-card-schema'
import { playerPreferences } from '../db/player-preferences-schema'
import { playerSportPositions, playerSportReputations } from '../db/player-sports-schema'
import { DomainError, type UserContext } from '../domain/context'
import { playerSports, type SportPositionRow } from './domain'

/* A player's sports (ADR 0070): their own rows only (RLS: app.user_id). */

async function loadSports(
  tx: Tx,
  userId: string,
  clubSports: readonly string[],
): Promise<PlayerSportsView> {
  const own = playerSportPositions
  const [prefs] = await tx
    .select({ sports: playerPreferences.sports })
    .from(playerPreferences)
    .where(eq(playerPreferences.userId, userId))
  const positions: SportPositionRow[] = await tx.select().from(own).where(eq(own.userId, userId))
  if (!positions.some((p) => p.sport === 'football')) {
    // A card made by a version that did not know this table yet.
    const [card] = await tx
      .select({ positions: playerProfiles.positions })
      .from(playerProfiles)
      .where(eq(playerProfiles.userId, userId))
    if (card && card.positions.length > 0)
      positions.push({ sport: 'football', positions: card.positions, shared: false })
  }
  const reputations = await tx
    .select()
    .from(playerSportReputations)
    .where(eq(playerSportReputations.userId, userId))
  return playerSports({ listed: prefs?.sports ?? [], positions, reputations, clubSports })
}

/** The caller's sports; `clubSports` are those of the teams they are in. */
export async function getPlayerSports(
  db: Database,
  user: UserContext,
  clubSports: readonly string[] = [],
): Promise<PlayerSportsView> {
  return withUser(db, user, (tx) => loadSports(tx, user.userId, clubSports))
}

/** One sport's positions in the caller's transaction, and football's copy on the card. */
export async function writeSportPositions(
  tx: Tx,
  userId: string,
  sport: CardSport,
  positions: readonly string[],
  now: Date,
  shared?: boolean,
): Promise<void> {
  const t = playerSportPositions
  if (positions.length === 0) {
    await tx.delete(t).where(and(eq(t.userId, userId), eq(t.sport, sport)))
  } else {
    const set = {
      positions: [...positions],
      updatedAt: now,
      ...(shared === undefined ? {} : { shared }),
    }
    await tx
      .insert(t)
      .values({ userId, sport, ...set })
      .onConflictDoUpdate({ target: [t.userId, t.sport], set })
  }
  if (sport === 'football') {
    await tx
      .update(playerProfiles)
      .set({ positions: [...positions], updatedAt: now })
      .where(eq(playerProfiles.userId, userId))
  }
}

/**
 * Saves the position of the given sports and leaves the others; an empty list takes one back. The
 * player gives it for others to see, so teammates of that sport read it from now on.
 */
export async function savePlayerPositions(
  db: Database,
  user: UserContext,
  raw: readonly SportPositionInput[],
  now: Date = new Date(),
): Promise<void> {
  const inputs = raw.map((r) => SportPositionInput.parse(r))
  await withUser(db, user, async (tx) => {
    for (const { sport, positions } of inputs)
      await writeSportPositions(tx, user.userId, sport, positions, now, true)
  })
}

/** Puts a sport at the end of the caller's own list, or takes it off; nothing else of it goes. */
export async function setPlayerSport(
  db: Database,
  user: UserContext,
  raw: string,
  listed: boolean,
  now: Date = new Date(),
): Promise<void> {
  const sport = CardSport.parse(raw)
  const t = playerPreferences
  await withUser(db, user, async (tx) => {
    // The row first, so that two clicks at once wait for each other.
    await tx
      .insert(t)
      .values({ userId: user.userId, sports: [], createdAt: now, updatedAt: now })
      .onConflictDoNothing()
    const [row] = await tx
      .select({ sports: t.sports })
      .from(t)
      .where(eq(t.userId, user.userId))
      .for('update')
    const others = row!.sports.filter((s) => s !== sport)
    const sports = !listed ? others : row!.sports.includes(sport) ? row!.sports : [...others, sport]
    if (sports.length > PLAYER_SPORTS_MAX)
      throw new DomainError('validation_failed', 'Too many sports')
    await tx.update(t).set({ sports, updatedAt: now }).where(eq(t.userId, user.userId))
  })
}
