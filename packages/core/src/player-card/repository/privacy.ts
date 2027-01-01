import { PLAYER_ATTRIBUTES, type PlayerAttribute, type PlayerDataExport } from '@scm/contract'
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  matchRosterEntries,
  matchRosters,
  playerAttributeStats,
  playerConductReports,
  playerConsentEvents,
  playerDirectory,
  playerProfiles,
  playerRatingResiduals,
  playerRatings,
  playerReputations,
  playerSkillRatings,
  playerStatsQueue,
} from '../../db/player-card-schema'
import { mobileDevices } from '../../db/notification-schema'
import { playerPreferences } from '../../db/player-preferences-schema'
import { playerSportPositions, playerSportReputations } from '../../db/player-sports-schema'
import { sportView } from '../../player-sports/domain'
import { preferencesView } from '../../player-preferences/repository'
import { matchPosts } from '../../db/schema-matches'
import type { UserContext } from '../../domain/context'
import type { Storage } from '../../storage'
import { ratingKey } from '../domain/aggregate'
import { buildOwnCard, ownAttributes, profileView, type AttributeRow } from '../domain/card'
import { PlayerCardError } from '../domain/errors'
import { PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { exportLook, forgetLook } from './looks'
import { aggregateAll, refreshAttributeStats } from './stats'
import { exportGivenStrengths, forgetStrengths, loadStrengths } from './strengths'
import { withPlayerStats } from './tx'

/*
 * Data subject rights (PDP law 2025, Decree 13; ADR 0039 section 6): export everything held
 * about the player in this domain, and delete the card. Both run as scm_player_stats, which
 * reads across clubs, and filter by the caller's own user id in every query.
 */

async function loadProfile(tx: Tx, userId: string, lock: boolean) {
  const q = tx.select().from(playerProfiles).where(eq(playerProfiles.userId, userId))
  const [p] = lock ? await q.for('update') : await q
  if (!p) throw new PlayerCardError('profile_required')
  return p
}

/** Everything held about the caller in the player card domain. */
export async function exportPlayerData(
  db: Database,
  user: UserContext,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
  storage: Pick<Storage, 'get'> | null = null,
): Promise<PlayerDataExport> {
  return withPlayerStats(db, async (tx) => {
    const profile = await loadProfile(tx, user.userId, false)
    const consents = await tx
      .select()
      .from(playerConsentEvents)
      .where(eq(playerConsentEvents.userId, user.userId))
      .orderBy(asc(playerConsentEvents.at), asc(playerConsentEvents.id))
    const [reputation] = await tx
      .select()
      .from(playerReputations)
      .where(eq(playerReputations.userId, user.userId))
    const [skill] = await tx
      .select()
      .from(playerSkillRatings)
      .where(eq(playerSkillRatings.userId, user.userId))
    const attributes = (await tx
      .select()
      .from(playerAttributeStats)
      .where(eq(playerAttributeStats.userId, user.userId))) as AttributeRow[]
    const matches = await tx
      .select({
        matchId: matchRosterEntries.matchId,
        startsAt: matchPosts.startsAt,
        side: matchRosterEntries.side,
        attendance: matchRosterEntries.attendance,
        rosterStatus: matchRosters.status,
      })
      .from(matchRosterEntries)
      .innerJoin(
        matchRosters,
        and(
          eq(matchRosters.matchId, matchRosterEntries.matchId),
          eq(matchRosters.side, matchRosterEntries.side),
        ),
      )
      .innerJoin(matchPosts, eq(matchPosts.id, matchRosterEntries.matchId))
      .where(eq(matchRosterEntries.userId, user.userId))
      .orderBy(asc(matchPosts.startsAt), asc(matchRosterEntries.matchId))
    const given = await tx
      .select()
      .from(playerRatings)
      .where(eq(playerRatings.raterUserId, user.userId))
      .orderBy(asc(playerRatings.matchId), asc(playerRatings.id))
    // The ratee as the rater saw them: the roster's display name, nothing else.
    const rateeNames = new Map<string, string | null>()
    if (given.length > 0) {
      const rows = await tx
        .select({
          matchId: matchRosterEntries.matchId,
          userId: matchRosterEntries.userId,
          displayName: matchRosterEntries.displayName,
        })
        .from(matchRosterEntries)
        .where(
          inArray(
            matchRosterEntries.matchId,
            given.map((g) => g.matchId),
          ),
        )
      for (const r of rows) if (r.userId) rateeNames.set(`${r.matchId}|${r.userId}`, r.displayName)
    }
    const [upheld] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(playerConductReports)
      .where(
        and(
          eq(playerConductReports.reportedUserId, user.userId),
          eq(playerConductReports.status, 'upheld'),
        ),
      )
    const [preferences] = await tx
      .select()
      .from(playerPreferences)
      .where(eq(playerPreferences.userId, user.userId))
    const positions = await tx
      .select()
      .from(playerSportPositions)
      .where(eq(playerSportPositions.userId, user.userId))
    const bySport = await tx
      .select()
      .from(playerSportReputations)
      .where(eq(playerSportReputations.userId, user.userId))
    const devices = await tx
      .select({
        platform: mobileDevices.platform,
        locale: mobileDevices.locale,
        createdAt: mobileDevices.createdAt,
        lastSeenAt: mobileDevices.lastSeenAt,
      })
      .from(mobileDevices)
      .where(eq(mobileDevices.userId, user.userId))
      .orderBy(asc(mobileDevices.createdAt))
    const sports = [...new Set([...positions, ...bySport].map((r) => r.sport))].sort()
    return {
      exportedAt: now.toISOString(),
      profile: profileView(profile),
      consents: consents.map((c) => ({
        purpose: c.purpose,
        action: c.action,
        termsVersion: c.termsVersion,
        at: c.at.toISOString(),
      })),
      card: buildOwnCard(profile, reputation ?? null, skill ?? null, attributes, rules),
      matches: matches.map((m) => ({ ...m, startsAt: m.startsAt.toISOString() })),
      ratingsGiven: given.map((g) => ({
        matchId: g.matchId,
        relation: g.relation,
        pace: g.pace,
        shooting: g.shooting,
        passing: g.passing,
        dribbling: g.dribbling,
        defending: g.defending,
        stamina: g.stamina,
        updatedAt: g.updatedAt.toISOString(),
        rateeDisplayName: rateeNames.get(`${g.matchId}|${g.rateeUserId}`) ?? null,
      })),
      ratingsReceived: ownAttributes(attributes, rules),
      conductReportsUpheld: upheld?.n ?? 0,
      preferences: preferences ? preferencesView(preferences) : null,
      sports: sports.map((sport) =>
        sportView(
          sport,
          positions.find((p) => p.sport === sport),
          bySport.find((r) => r.sport === sport),
        ),
      ),
      strengthsGiven: await exportGivenStrengths(tx, user.userId),
      strengthsReceived: await loadStrengths(tx, user.userId, rules),
      look: await exportLook(tx, storage, user.userId),
      devices: devices.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        lastSeenAt: d.lastSeenAt.toISOString(),
      })),
    }
  })
}

/** One deleted rater's ratings of one player on one attribute. */
type Fold = { n: number; sumW: number; sumWs: number; teams: Set<string> }

/**
 * Deletes the caller's card (erasure). Ratings the player gave become anonymous per-ratee
 * aggregates (their effective weights at deletion time, combined per ratee like the
 * aggregator does) and are deleted; ratings they received, projections and the profile are
 * deleted; roster entries and reports keep the club's record without the person; the
 * withdrawal of consent is logged. One transaction. The picture's file goes with the next
 * `purgeCardPhotos`, which the caller runs right after.
 */
export async function deletePlayerProfile(
  db: Database,
  user: UserContext,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<void> {
  await withPlayerStats(db, (tx) => deletePlayerProfileInTx(tx, user, now, rules))
}

/** `deletePlayerProfile` inside a transaction that already runs as scm_player_stats. */
export async function deletePlayerProfileInTx(
  tx: Tx,
  user: UserContext,
  now: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<void> {
  const profile = await loadProfile(tx, user.userId, true)
  const agg = await aggregateAll(tx, rules)
  const given = await tx
    .select()
    .from(playerRatings)
    .where(eq(playerRatings.raterUserId, user.userId))
    .orderBy(asc(playerRatings.rateeUserId), asc(playerRatings.matchId))

  // Per (ratee, attribute): the same combination as the aggregator (mean weight * sqrt(n)).
  const folds = new Map<string, Fold>()
  for (const g of given) {
    const w = agg.weights.get(
      ratingKey({ matchId: g.matchId, raterId: g.raterUserId, rateeId: g.rateeUserId }),
    )!
    for (const a of PLAYER_ATTRIBUTES) {
      const v = g[a]
      if (v === null) continue
      const key = `${g.rateeUserId}|${a}`
      const f = folds.get(key) ?? { n: 0, sumW: 0, sumWs: 0, teams: new Set<string>() }
      f.n += 1
      f.sumW += w
      f.sumWs += w * v
      if (g.relation === 'opponent') f.teams.add(g.raterClubId)
      folds.set(key, f)
    }
  }
  for (const key of [...folds.keys()].sort()) {
    const f = folds.get(key)!
    const [ratee, attribute] = key.split('|') as [string, PlayerAttribute]
    const weight = f.sumW / Math.sqrt(f.n)
    const weightedSum = f.sumW > 0 ? (weight * f.sumWs) / f.sumW : 0
    const [prev] = await tx
      .select()
      .from(playerRatingResiduals)
      .where(
        and(
          eq(playerRatingResiduals.rateeUserId, ratee),
          eq(playerRatingResiduals.attribute, attribute),
        ),
      )
      .for('update')
    const values = {
      weight: (prev?.weight ?? 0) + weight,
      weightedSum: (prev?.weightedSum ?? 0) + weightedSum,
      ratings: (prev?.ratings ?? 0) + f.n,
      raters: (prev?.raters ?? 0) + 1,
      raterClubIds: [...new Set([...(prev?.raterClubIds ?? []), ...f.teams])].sort(),
      updatedAt: now,
    }
    if (prev) {
      await tx
        .update(playerRatingResiduals)
        .set(values)
        .where(
          and(
            eq(playerRatingResiduals.rateeUserId, ratee),
            eq(playerRatingResiduals.attribute, attribute),
          ),
        )
    } else {
      await tx.insert(playerRatingResiduals).values({ rateeUserId: ratee, attribute, ...values })
    }
  }

  const me = user.userId
  await tx
    .delete(playerRatings)
    .where(or(eq(playerRatings.raterUserId, me), eq(playerRatings.rateeUserId, me)))
  await tx.delete(playerRatingResiduals).where(eq(playerRatingResiduals.rateeUserId, me))
  await tx.delete(playerReputations).where(eq(playerReputations.userId, me))
  await tx.delete(playerSportReputations).where(eq(playerSportReputations.userId, me))
  // What came from the card goes with it; what the player saved for their teams is not the card's.
  await tx
    .delete(playerSportPositions)
    .where(and(eq(playerSportPositions.userId, me), eq(playerSportPositions.shared, false)))
  await forgetStrengths(tx, me, now)
  await forgetLook(tx, me, now)
  await tx.delete(playerSkillRatings).where(eq(playerSkillRatings.userId, me))
  await tx.delete(playerAttributeStats).where(eq(playerAttributeStats.userId, me))
  await tx
    .update(matchRosterEntries)
    .set({ userId: null, displayName: null })
    .where(eq(matchRosterEntries.userId, me))
  await tx
    .update(playerConductReports)
    .set({ reportedUserId: null })
    .where(eq(playerConductReports.reportedUserId, me))
  await tx.delete(playerStatsQueue).where(eq(playerStatsQueue.subjectId, me))
  await tx.delete(playerDirectory).where(eq(playerDirectory.userId, me))
  await tx.delete(playerProfiles).where(eq(playerProfiles.userId, me))
  await tx.insert(playerConsentEvents).values({
    userId: me,
    purpose: 'player_card',
    action: 'withdrawn',
    termsVersion: profile.termsVersion,
    at: now,
  })
  await refreshAttributeStats(tx, now, rules)
}
