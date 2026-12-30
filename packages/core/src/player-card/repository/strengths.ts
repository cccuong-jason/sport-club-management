import {
  isCardSport,
  isSportSkill,
  SPORT_SKILLS,
  StrengthPickInput,
  type CardSport,
  type OpenStrengthsList,
  type SportSkill,
  type SportStrengths,
  type StrengthPerson,
  type StrengthsToPick,
} from '@scm/contract'
import { and, asc, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { enterClub, type Database, type Tx } from '../../db/client'
import { gamePlaces, games } from '../../db/games-schema'
import { matchRosterEntries, matchRosters, playerProfiles } from '../../db/player-card-schema'
import {
  playerStrengthPicks,
  playerStrengthResiduals,
  playerStrengths,
} from '../../db/player-strengths-schema'
import { clubMembers } from '../../db/schema'
import { matchPosts } from '../../db/schema-matches'
import type { ClubContext, UserContext } from '../../domain/context'
import { withGameUser } from '../../games/repository/tx'
import { withMatchClub } from '../../matches/repository/tx'
import { assertId, notFound } from '../../repositories/guards'
import { PlayerCardError } from '../domain/errors'
import { playersConfirmedAt } from '../domain/roster'
import { HOUR_MS, PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import {
  addCounts,
  countPeople,
  lastBatchAt,
  picksToReveal,
  sportStrengths,
  type SkillCounts,
} from '../domain/strengths'
import { directoryNames, loadClubMatch } from './rosters'

/*
 * Strengths (ADR 0076). A choice is written and read by the person who made it and by nobody else
 * (RLS). What others see are counts of different people, and those move only in batches
 * (`revealStrengths`), so nobody can tell from the moment of a change whose choice it was.
 */

const picks = playerStrengthPicks

/** One person who was there. */
type Person = {
  id: string
  userId: string
  displayName: string
  relation: StrengthPerson['relation']
}

/** One game or match as the caller may see it. */
type Occasion = {
  source: 'game' | 'match'
  id: string
  sport: CardSport
  startsAt: Date
  /** Null until it is settled who was there. */
  closesAt: Date | null
  /** The caller really played. */
  present: boolean
  people: Person[]
}

const hours = (from: Date, n: number) => new Date(from.getTime() + n * HOUR_MS)
const ofOccasion = (o: Pick<Occasion, 'source' | 'id'>) =>
  o.source === 'game' ? eq(picks.gameId, o.id) : eq(picks.matchId, o.id)

/**
 * A game of individual players: whoever holds a confirmed place once it was played. No-shows are
 * marked by the organiser. The caller's own place is locked on a write, so their choices queue up.
 */
async function loadGameOccasion(
  tx: Tx,
  userId: string,
  gameId: string,
  lock: boolean,
  rules: PlayerCardRules,
): Promise<Occasion> {
  const [g] = await tx
    .select({
      sport: games.sport,
      status: games.status,
      startsAt: games.startsAt,
      endsAt: games.endsAt,
    })
    .from(games)
    .where(eq(games.id, gameId))
  const mine = tx
    .select({ id: gamePlaces.id, state: gamePlaces.state })
    .from(gamePlaces)
    .where(
      and(
        eq(gamePlaces.gameId, gameId),
        eq(gamePlaces.userId, userId),
        eq(gamePlaces.state, 'confirmed'),
      ),
    )
  const [me] = lock ? await mine.for('update') : await mine
  // Whoever never held a place learns nothing, not even that the game exists.
  if (!g || !isCardSport(g.sport)) throw notFound('Game')
  if (!me) {
    const [past] = await tx
      .select({ id: gamePlaces.id })
      .from(gamePlaces)
      .where(and(eq(gamePlaces.gameId, gameId), eq(gamePlaces.userId, userId)))
      .limit(1)
    if (!past) throw notFound('Game')
  }
  const settled = g.status === 'played'
  const rows =
    settled && me
      ? await tx
          .select({
            id: gamePlaces.id,
            userId: gamePlaces.userId,
            displayName: gamePlaces.displayName,
          })
          .from(gamePlaces)
          .where(
            and(
              eq(gamePlaces.gameId, gameId),
              eq(gamePlaces.state, 'confirmed'),
              ne(gamePlaces.userId, userId),
            ),
          )
          .orderBy(asc(gamePlaces.id))
      : []
  const cards = await directoryNames(
    tx,
    rows.map((r) => r.userId),
  )
  return {
    source: 'game',
    id: gameId,
    sport: g.sport,
    startsAt: g.startsAt,
    closesAt: settled ? hours(g.endsAt, rules.strengths.windowHours) : null,
    present: me !== undefined,
    people: rows
      .filter((r) => cards.has(r.userId))
      .map((r) => ({ ...r, displayName: cards.get(r.userId)!, relation: null })),
  }
}

/** A match between clubs: the players both captains confirmed (ADR 0039). */
async function loadMatchOccasion(
  tx: Tx,
  ctx: ClubContext,
  matchId: string,
  now: Date,
  lock: boolean,
  rules: PlayerCardRules,
): Promise<Occasion> {
  const { match } = await loadClubMatch(tx, ctx.clubId, matchId, now, false)
  if (!isCardSport(match.sport)) throw notFound('Match')
  const rosters = await tx
    .select({ status: matchRosters.status, confirmedAt: matchRosters.confirmedAt })
    .from(matchRosters)
    .where(eq(matchRosters.matchId, match.id))
  const confirmedAt = match.status === 'played' ? playersConfirmedAt(rosters) : null
  const mine = tx
    .select()
    .from(matchRosterEntries)
    .where(
      and(
        eq(matchRosterEntries.matchId, match.id),
        eq(matchRosterEntries.clubId, ctx.clubId),
        eq(matchRosterEntries.userId, ctx.userId),
      ),
    )
  const [me] = lock ? await mine.for('update') : await mine
  const present = me?.attendance === 'played'
  const rows =
    confirmedAt && present
      ? await tx
          .select()
          .from(matchRosterEntries)
          .where(
            and(
              eq(matchRosterEntries.matchId, match.id),
              eq(matchRosterEntries.attendance, 'played'),
              ne(matchRosterEntries.id, me.id),
            ),
          )
          .orderBy(asc(matchRosterEntries.id))
      : []
  const cards = await directoryNames(
    tx,
    rows.map((r) => r.userId),
  )
  return {
    source: 'match',
    id: match.id,
    sport: match.sport,
    startsAt: match.startsAt,
    closesAt: confirmedAt ? hours(confirmedAt, rules.strengths.windowHours) : null,
    present,
    people: rows.flatMap((r) =>
      r.userId && cards.has(r.userId)
        ? [
            {
              id: r.id,
              userId: r.userId,
              displayName: cards.get(r.userId)!,
              relation: r.side === me!.side ? ('teammate' as const) : ('opponent' as const),
            },
          ]
        : [],
    ),
  }
}

async function hasCard(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ userId: playerProfiles.userId })
    .from(playerProfiles)
    .where(eq(playerProfiles.userId, userId))
  return row !== undefined
}

const isOpen = (o: Occasion, now: Date) =>
  o.present && o.closesAt !== null && now.getTime() <= o.closesAt.getTime()

async function buildView(
  tx: Tx,
  userId: string,
  o: Occasion,
  now: Date,
  rules: PlayerCardRules,
): Promise<StrengthsToPick> {
  const given = await tx
    .select({ rateeUserId: picks.rateeUserId, skills: picks.skills })
    .from(picks)
    .where(and(ofOccasion(o), eq(picks.raterUserId, userId)))
  const of = new Map(given.map((g) => [g.rateeUserId, g.skills]))
  return {
    source: o.source,
    id: o.id,
    sport: o.sport,
    startsAt: o.startsAt.toISOString(),
    open: isOpen(o, now),
    closesAt: o.closesAt?.toISOString() ?? null,
    hasCard: await hasCard(tx, userId),
    peopleLeft: Math.max(0, rules.strengths.maxPeople - given.length),
    skills: [...SPORT_SKILLS[o.sport]],
    people: o.people.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      relation: p.relation,
      skills: of.get(p.userId) ?? [],
    })),
  }
}

/** Writes one choice; the occasion was loaded with the caller's own entry locked. */
async function writePick(
  tx: Tx,
  userId: string,
  o: Occasion,
  personId: string,
  skills: SportSkill[],
  now: Date,
  rules: PlayerCardRules,
): Promise<void> {
  if (!o.closesAt)
    throw new PlayerCardError(o.source === 'game' ? 'match_not_played' : 'rosters_not_confirmed')
  if (!o.present) throw new PlayerCardError('not_a_confirmed_participant')
  if (!isOpen(o, now)) throw new PlayerCardError('rating_window_closed')
  if (!(await hasCard(tx, userId))) throw new PlayerCardError('profile_required')
  const person = o.people.find((p) => p.id === personId)
  if (!person) throw new PlayerCardError('player_not_rateable')
  if (skills.some((s) => !isSportSkill(o.sport, s))) throw new PlayerCardError('skill_not_of_sport')
  const mine = and(ofOccasion(o), eq(picks.raterUserId, userId))
  const theirs = and(mine, eq(picks.rateeUserId, person.userId))
  if (skills.length === 0) {
    await tx.delete(picks).where(theirs)
    return
  }
  const others = await tx
    .select({ id: picks.id })
    .from(picks)
    .where(and(mine, ne(picks.rateeUserId, person.userId)))
  if (others.length >= rules.strengths.maxPeople) throw new PlayerCardError('rating_cap_reached')
  await tx
    .insert(picks)
    .values({
      source: o.source,
      gameId: o.source === 'game' ? o.id : null,
      matchId: o.source === 'match' ? o.id : null,
      sport: o.sport,
      raterUserId: userId,
      rateeUserId: person.userId,
      skills,
      closesAt: o.closesAt,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        o.source === 'game' ? picks.gameId : picks.matchId,
        picks.raterUserId,
        picks.rateeUserId,
      ],
      set: { skills, closesAt: o.closesAt, updatedAt: now },
    })
}

/** Who the caller may choose strengths for after a game they played in, and what they chose. */
export async function getGameStrengths(
  db: Database,
  user: UserContext,
  gameId: string,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<StrengthsToPick> {
  const id = assertId(gameId, 'Game')
  return withGameUser(db, user, async (tx) =>
    buildView(
      tx,
      user.userId,
      await loadGameOccasion(tx, user.userId, id, false, rules),
      now,
      rules,
    ),
  )
}

/** Up to two strengths of one person of the game; none takes the choice back. */
export async function pickGameStrengths(
  db: Database,
  user: UserContext,
  gameId: string,
  personId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<StrengthsToPick> {
  const id = assertId(gameId, 'Game')
  const person = assertId(personId, 'Player')
  const { skills } = StrengthPickInput.parse(raw)
  return withGameUser(db, user, async (tx) => {
    const o = await loadGameOccasion(tx, user.userId, id, true, rules)
    await writePick(tx, user.userId, o, person, skills, now, rules)
    return buildView(tx, user.userId, o, now, rules)
  })
}

/** The same after a match between clubs, for a player of one of its rosters. */
export async function getMatchStrengths(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<StrengthsToPick> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) =>
    buildView(tx, ctx.userId, await loadMatchOccasion(tx, ctx, id, now, false, rules), now, rules),
  )
}

export async function pickMatchStrengths(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  personId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<StrengthsToPick> {
  const id = assertId(matchId, 'Match')
  const person = assertId(personId, 'Player')
  const { skills } = StrengthPickInput.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const o = await loadMatchOccasion(tx, ctx, id, now, true, rules)
    await writePick(tx, ctx.userId, o, person, skills, now, rules)
    return buildView(tx, ctx.userId, o, now, rules)
  })
}

/** Games and matches the caller can choose strengths for now; the first to close on top. */
export async function listOpenStrengths(
  db: Database,
  user: UserContext,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<OpenStrengthsList> {
  const since = hours(now, -rules.strengths.windowHours)
  return withGameUser(db, user, async (tx) => {
    const played = await tx
      .select({
        id: games.id,
        sport: games.sport,
        startsAt: games.startsAt,
        endsAt: games.endsAt,
        others: sql<number>`(select count(*)::int from ${gamePlaces} o
          where o.game_id = ${games.id} and o.state = 'confirmed' and o.user_id <> ${user.userId}
            and exists (select 1 from player_directory d where d.user_id = o.user_id))`,
      })
      .from(gamePlaces)
      .innerJoin(games, eq(games.id, gamePlaces.gameId))
      .where(
        and(
          eq(gamePlaces.userId, user.userId),
          eq(gamePlaces.state, 'confirmed'),
          eq(games.status, 'played'),
          gt(games.endsAt, since),
        ),
      )
    const items: OpenStrengthsList['items'] = played.flatMap((g) =>
      isCardSport(g.sport) && g.others > 0
        ? [
            {
              source: 'game' as const,
              id: g.id,
              clubId: null,
              sport: g.sport,
              startsAt: g.startsAt.toISOString(),
              closesAt: hours(g.endsAt, rules.strengths.windowHours).toISOString(),
              started: false,
            },
          ]
        : [],
    )
    const clubs = await tx
      .select({ clubId: clubMembers.clubId })
      .from(clubMembers)
      .where(
        and(
          eq(clubMembers.userId, user.userId),
          inArray(clubMembers.status, ['active', 'leaving']),
        ),
      )
      .orderBy(asc(clubMembers.clubId))
    for (const { clubId } of clubs) {
      // Matches are read club by club, as every match is (ADR 0021).
      await enterClub(tx, clubId)
      const rows = await tx
        .select({
          id: matchPosts.id,
          sport: matchPosts.sport,
          startsAt: matchPosts.startsAt,
          confirmedAt: sql<
            string | null
          >`(select case when count(*) = 2 then max(r.confirmed_at) end
            from ${matchRosters} r where r.match_id = ${matchPosts.id} and r.status = 'confirmed')`,
        })
        .from(matchRosterEntries)
        .innerJoin(matchPosts, eq(matchPosts.id, matchRosterEntries.matchId))
        .where(
          and(
            eq(matchRosterEntries.userId, user.userId),
            eq(matchRosterEntries.clubId, clubId),
            eq(matchRosterEntries.attendance, 'played'),
            eq(matchPosts.status, 'played'),
            // A roster is confirmed within days of the match, never months later.
            gt(matchPosts.startsAt, hours(since, -30 * 24)),
          ),
        )
      for (const m of rows) {
        if (!m.confirmedAt || !isCardSport(m.sport)) continue
        const closesAt = hours(new Date(m.confirmedAt), rules.strengths.windowHours)
        if (closesAt < now) continue
        items.push({
          source: 'match',
          id: m.id,
          clubId,
          sport: m.sport,
          startsAt: m.startsAt.toISOString(),
          closesAt: closesAt.toISOString(),
          started: false,
        })
      }
    }
    if (items.length > 0) {
      const ids = items.map((i) => i.id)
      const given = await tx
        .select({ gameId: picks.gameId, matchId: picks.matchId })
        .from(picks)
        .where(
          and(
            eq(picks.raterUserId, user.userId),
            or(inArray(picks.gameId, ids), inArray(picks.matchId, ids)),
          ),
        )
      const done = new Set(given.map((g) => g.gameId ?? g.matchId))
      for (const i of items) i.started = done.has(i.id)
    }
    items.sort((a, b) => a.closesAt.localeCompare(b.closesAt) || a.id.localeCompare(b.id))
    return { items }
  })
}

/** The numbers one card shows: its owner's own, or a public card's (RLS decides). */
export async function loadStrengths(
  tx: Tx,
  userId: string,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<SportStrengths[]> {
  const rows = await tx
    .select()
    .from(playerStrengths)
    .where(eq(playerStrengths.userId, userId))
    .orderBy(asc(playerStrengths.sport))
  return rows.flatMap((r) => sportStrengths(r.sport, r.raters, r.counts, rules.strengths) ?? [])
}

// ---------------------------------------------------------------------------
// The batch (scm_player_stats)

/** Counts anew what was revealed about these people in these sports, with what deleted people chose. */
export async function recountStrengths(
  tx: Tx,
  who: readonly { userId: string; sport: CardSport }[],
  now: Date,
): Promise<void> {
  const s = playerStrengths
  for (const { userId, sport } of who) {
    const revealed = await tx
      .select({ raterId: picks.raterUserId, skills: picks.skills })
      .from(picks)
      .where(
        and(
          eq(picks.rateeUserId, userId),
          eq(picks.sport, sport),
          sql`${picks.revealedAt} is not null`,
        ),
      )
    const [rest] = await tx
      .select()
      .from(playerStrengthResiduals)
      .where(
        and(eq(playerStrengthResiduals.userId, userId), eq(playerStrengthResiduals.sport, sport)),
      )
    const now_ = countPeople(revealed)
    const set = {
      raters: now_.raters + (rest?.raters ?? 0),
      counts: addCounts(now_.counts, rest?.counts ?? {}),
      updatedAt: now,
    }
    if (set.raters === 0) {
      await tx.delete(s).where(and(eq(s.userId, userId), eq(s.sport, sport)))
      continue
    }
    await tx
      .insert(s)
      .values({ userId, sport, ...set })
      .onConflictDoUpdate({ target: [s.userId, s.sport], set })
  }
}

/**
 * Both people really were there: known for good once the window has closed. Names are written out,
 * because drizzle leaves the table away in a select from one table.
 */
const BOTH_PRESENT = sql<boolean>`case when player_strength_picks.source = 'game' then
    exists (select 1 from game_places a join game_places b on b.game_id = a.game_id
            join games g on g.id = a.game_id
            where a.game_id = player_strength_picks.game_id and g.status = 'played'
              and a.user_id = player_strength_picks.rater_user_id and a.state = 'confirmed'
              and b.user_id = player_strength_picks.ratee_user_id and b.state = 'confirmed')
  else
    exists (select 1 from match_roster_entries a join match_roster_entries b on b.match_id = a.match_id
            where a.match_id = player_strength_picks.match_id
              and a.user_id = player_strength_picks.rater_user_id and a.attendance = 'played'
              and b.user_id = player_strength_picks.ratee_user_id and b.attendance = 'played')
      and 2 = (select count(*) from match_rosters r
               where r.match_id = player_strength_picks.match_id and r.status = 'confirmed')
  end`

/**
 * Takes waiting choices into the numbers, once a day and in groups of different people
 * (`picksToReveal`). Choices about or by somebody who turned out not to have played are dropped.
 * People who have not played enough yet keep waiting. Safe to run at any time, any number of times.
 */
export async function revealStrengths(
  tx: Tx,
  now: Date,
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<{ revealed: number; dropped: number }> {
  const batchAt = lastBatchAt(now, rules.strengths)
  // One batch a day: a choice that becomes ready at noon waits for tomorrow with the others.
  const [ran] = await tx
    .select({ id: picks.id })
    .from(picks)
    .where(gte(picks.revealedAt, batchAt))
    .limit(1)
  if (ran) return { revealed: 0, dropped: 0 }
  const waiting = await tx
    .select({
      id: picks.id,
      rateeId: picks.rateeUserId,
      raterId: picks.raterUserId,
      sport: picks.sport,
      present: BOTH_PRESENT,
      played: sql<number>`coalesce((select r.matches_played from player_reputations r
        where r.user_id = player_strength_picks.rater_user_id), 0)`,
    })
    .from(picks)
    .where(and(isNull(picks.revealedAt), lte(picks.closesAt, batchAt)))
    .orderBy(asc(picks.id))
  const absent = waiting.filter((p) => !p.present).map((p) => p.id)
  if (absent.length > 0) await tx.delete(picks).where(inArray(picks.id, absent))
  const ready = picksToReveal(
    waiting.filter((p) => p.present && p.played >= rules.strengths.raterMinPlayed),
    rules.strengths,
  )
  if (ready.length > 0) {
    await tx
      .update(picks)
      .set({ revealedAt: now })
      .where(
        inArray(
          picks.id,
          ready.map((p) => p.id),
        ),
      )
    const who = new Map(
      ready.map((p) => [`${p.rateeId}|${p.sport}`, { userId: p.rateeId, sport: p.sport }]),
    )
    await recountStrengths(tx, [...who.values()], now)
  }
  return { revealed: ready.length, dropped: absent.length }
}

/**
 * Erasure: what the person chose for others stays as numbers that name nobody, so no card falls
 * because somebody left; what still waited goes. What others chose for them goes entirely.
 */
export async function forgetStrengths(tx: Tx, userId: string, now: Date): Promise<void> {
  const given = await tx
    .select({
      raterId: picks.raterUserId,
      rateeId: picks.rateeUserId,
      sport: picks.sport,
      skills: picks.skills,
    })
    .from(picks)
    .where(and(eq(picks.raterUserId, userId), sql`${picks.revealedAt} is not null`))
    .orderBy(asc(picks.rateeUserId), asc(picks.sport))
  const groups = new Map<string, typeof given>()
  for (const g of given) {
    const key = `${g.rateeId}|${g.sport}`
    groups.set(key, [...(groups.get(key) ?? []), g])
  }
  const r = playerStrengthResiduals
  for (const group of groups.values()) {
    const { rateeId, sport } = group[0]!
    const mine = countPeople(group)
    const [prev] = await tx
      .select()
      .from(r)
      .where(and(eq(r.userId, rateeId), eq(r.sport, sport)))
      .for('update')
    const set: { raters: number; counts: SkillCounts; updatedAt: Date } = {
      raters: (prev?.raters ?? 0) + 1,
      counts: addCounts(prev?.counts ?? {}, mine.counts),
      updatedAt: now,
    }
    await tx
      .insert(r)
      .values({ userId: rateeId, sport, ...set })
      .onConflictDoUpdate({ target: [r.userId, r.sport], set })
  }
  await tx.delete(picks).where(or(eq(picks.raterUserId, userId), eq(picks.rateeUserId, userId)))
  await tx.delete(r).where(eq(r.userId, userId))
  await tx.delete(playerStrengths).where(eq(playerStrengths.userId, userId))
}

/** What the person chose, with the names as they saw them then. */
export async function exportGivenStrengths(tx: Tx, userId: string) {
  const rows = await tx
    .select({
      source: picks.source,
      id: sql<string>`coalesce(${picks.gameId}, ${picks.matchId})`,
      sport: picks.sport,
      displayName: sql<string | null>`coalesce(
        (select p.display_name from game_places p
          where p.game_id = player_strength_picks.game_id and p.user_id = player_strength_picks.ratee_user_id limit 1),
        (select e.display_name from match_roster_entries e
          where e.match_id = player_strength_picks.match_id and e.user_id = player_strength_picks.ratee_user_id limit 1))`,
      skills: picks.skills,
      updatedAt: picks.updatedAt,
    })
    .from(picks)
    .where(eq(picks.raterUserId, userId))
    .orderBy(asc(picks.createdAt), asc(picks.id))
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }))
}
