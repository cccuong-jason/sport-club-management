import { PlayerPreferencesInput, type PlayerPreferencesView } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { withUser, type Database } from '../db/client'
import { playerPreferences } from '../db/player-preferences-schema'
import type { UserContext } from '../domain/context'

/* What a player said suits them (ADR 0064): their own row only (RLS: app.user_id). */

type Row = typeof playerPreferences.$inferSelect

export const preferencesView = (r: Row): PlayerPreferencesView => ({
  sports: r.sports,
  suitLevel: r.suitLevel,
  onboarding: r.onboarding,
  onboardedAt: r.onboardedAt?.toISOString() ?? null,
  figure: r.figure,
})

/** The caller's answers, or null when they never gave one nor put it off. */
export async function getPlayerPreferences(
  db: Database,
  user: UserContext,
): Promise<PlayerPreferencesView | null> {
  return withUser(db, user, async (tx) => {
    const [row] = await tx
      .select()
      .from(playerPreferences)
      .where(eq(playerPreferences.userId, user.userId))
    return row ? preferencesView(row) : null
  })
}

/**
 * Saves what is given and keeps the rest; one statement, so a double press is harmless. Putting the
 * questions off never undoes having finished them, and the first end keeps its time.
 */
export async function savePlayerPreferences(
  db: Database,
  user: UserContext,
  raw: PlayerPreferencesInput,
  now: Date = new Date(),
): Promise<PlayerPreferencesView> {
  const { sports, suitLevel, onboarding, figure } = PlayerPreferencesInput.parse(raw)
  const t = playerPreferences
  return withUser(db, user, async (tx) => {
    const [row] = await tx
      .insert(t)
      .values({
        userId: user.userId,
        sports: sports ?? [],
        suitLevel: suitLevel ?? null,
        onboarding: onboarding ?? null,
        onboardedAt: onboarding ? now : null,
        figure: figure ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: t.userId,
        set: {
          ...(sports && { sports }),
          ...(suitLevel !== undefined && { suitLevel }),
          ...(figure !== undefined && { figure }),
          ...(onboarding && {
            onboarding:
              onboarding === 'finished' ? onboarding : sql`coalesce(${t.onboarding}, 'skipped')`,
            onboardedAt:
              onboarding === 'finished'
                ? sql`case when ${t.onboarding} = 'finished' then ${t.onboardedAt} else excluded.onboarded_at end`
                : sql`coalesce(${t.onboardedAt}, excluded.onboarded_at)`,
          }),
          updatedAt: now,
        },
      })
      .returning()
    return preferencesView(row!)
  })
}
