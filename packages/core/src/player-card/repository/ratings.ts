import {
  PLAYER_ATTRIBUTES,
  PlayerRatingInput,
  type GivenRatingView,
  type MatchRatingsView,
} from '@scm/contract'
import { and, asc, eq, ne } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  matchRosterEntries,
  matchRosters,
  playerProfiles,
  playerRatings,
  playerReputations,
} from '../../db/player-card-schema'
import type { ClubContext } from '../../domain/context'
import { withMatchClub } from '../../matches/repository/tx'
import { assertId } from '../../repositories/guards'
import { PlayerCardError } from '../domain/errors'
import { playersConfirmedAt, ratingClosesAt } from '../domain/roster'
import { PLAYER_CARD_RULES, type PlayerCardRules } from '../domain/rules'
import { directoryNames, loadClubMatch } from './rosters'
import { enqueueRatingsRefresh } from './stats'

/*
 * Peer ratings (ADR 0039 section 4). A rating is written by its rater, in their club's
 * context, and is readable by that rater only (RLS). Raters stay anonymous: nothing here
 * returns anyone's rating of the caller.
 */

type RatingRow = typeof playerRatings.$inferSelect
type EntryRow = typeof matchRosterEntries.$inferSelect

function givenView(r: RatingRow, entryId: string): GivenRatingView {
  return {
    entryId,
    relation: r.relation,
    pace: r.pace,
    shooting: r.shooting,
    passing: r.passing,
    dribbling: r.dribbling,
    defending: r.defending,
    stamina: r.stamina,
    updatedAt: r.updatedAt.toISOString(),
  }
}

type RatingContext = {
  matchId: string
  /** The match has a pitch size: football or futsal. */
  rated: boolean
  closesAt: Date | null
  open: boolean
  me: EntryRow | null
  entries: EntryRow[]
}

async function ratingContext(
  tx: Tx,
  ctx: ClubContext,
  matchId: string,
  now: Date,
  lockMe: boolean,
  rules: PlayerCardRules,
): Promise<RatingContext> {
  const { match } = await loadClubMatch(tx, ctx.clubId, matchId, now, false)
  const rosters = await tx
    .select({ status: matchRosters.status, confirmedAt: matchRosters.confirmedAt })
    .from(matchRosters)
    .where(eq(matchRosters.matchId, match.id))
  const confirmedAt = match.status === 'played' ? playersConfirmedAt(rosters) : null
  const closesAt = ratingClosesAt(confirmedAt, rules.ratings.windowHours)
  const entries = await tx
    .select()
    .from(matchRosterEntries)
    .where(eq(matchRosterEntries.matchId, match.id))
    .orderBy(asc(matchRosterEntries.id))
  // The rater's own entry, locked: concurrent ratings by one rater serialize on it (caps).
  const q = tx
    .select()
    .from(matchRosterEntries)
    .where(
      and(
        eq(matchRosterEntries.matchId, match.id),
        eq(matchRosterEntries.clubId, ctx.clubId),
        eq(matchRosterEntries.userId, ctx.userId),
      ),
    )
  const [me] = lockMe ? await q.for('update') : await q
  return {
    matchId: match.id,
    rated: match.pitchType !== null,
    closesAt,
    open: match.pitchType !== null && confirmedAt !== null && now.getTime() <= closesAt!.getTime(),
    me: me ?? null,
    entries,
  }
}

const relationOf = (me: EntryRow, e: EntryRow) =>
  e.side === me.side ? ('teammate' as const) : ('opponent' as const)

/** Who the caller may rate in this match, and the ratings they gave. */
export async function getMatchPlayerRatings(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<MatchRatingsView> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const rc = await ratingContext(tx, ctx, id, now, false, rules)
    const me = rc.me?.attendance === 'played' ? rc.me : null
    const given = me
      ? await tx
          .select()
          .from(playerRatings)
          .where(and(eq(playerRatings.matchId, id), eq(playerRatings.raterUserId, ctx.userId)))
      : []
    const entryOf = new Map(rc.entries.map((e) => [e.userId, e]))
    const names = await directoryNames(
      tx,
      rc.entries.map((e) => e.userId),
    )
    const rateable = me
      ? rc.entries
          .filter(
            (e) => e.attendance === 'played' && e.userId && e.id !== me.id && names.has(e.userId),
          )
          .map((e) => ({
            entryId: e.id,
            displayName: e.displayName ?? names.get(e.userId!) ?? null,
            relation: relationOf(me, e),
          }))
      : []
    const used = (rel: 'opponent' | 'teammate') => given.filter((g) => g.relation === rel).length
    const R = rules.ratings
    return {
      matchId: id,
      open: rc.open && me !== null,
      closesAt: rc.closesAt?.toISOString() ?? null,
      opponentsLeft: Math.max(0, R.maxOpponents - used('opponent')),
      teammatesLeft: Math.max(0, R.maxTeammates - used('teammate')),
      rateable,
      given: given
        .filter((g) => entryOf.has(g.rateeUserId))
        .map((g) => givenView(g, entryOf.get(g.rateeUserId)!.id)),
    }
  })
}

/**
 * Rates one participant of a match both rosters confirmed, within the window. One rating per
 * rater, ratee and match: a second call replaces it. At most `maxOpponents` opponents and
 * `maxTeammates` teammates per match, counted under a lock on the rater's roster entry.
 */
export async function ratePlayer(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  entryId: string,
  raw: unknown,
  now: Date = new Date(),
  rules: PlayerCardRules = PLAYER_CARD_RULES,
): Promise<GivenRatingView> {
  const id = assertId(matchId, 'Match')
  const target = assertId(entryId, 'Roster entry')
  const input = PlayerRatingInput.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const rc = await ratingContext(tx, ctx, id, now, true, rules)
    // The six columns are football's words (ADR 0076).
    if (!rc.rated) throw new PlayerCardError('roster_not_supported')
    if (!rc.closesAt) throw new PlayerCardError('rosters_not_confirmed')
    if (!rc.me || rc.me.attendance !== 'played')
      throw new PlayerCardError('not_a_confirmed_participant')
    if (!rc.open) throw new PlayerCardError('rating_window_closed')
    const me = rc.me
    const [profile] = await tx
      .select({ userId: playerProfiles.userId })
      .from(playerProfiles)
      .where(eq(playerProfiles.userId, ctx.userId))
    if (!profile) throw new PlayerCardError('profile_required')
    const ratee = rc.entries.find((e) => e.id === target)
    if (!ratee) throw new PlayerCardError('not_a_confirmed_participant')
    if (ratee.id === me.id) throw new PlayerCardError('cannot_rate_self')
    if (ratee.attendance !== 'played') throw new PlayerCardError('not_a_confirmed_participant')
    if (!ratee.userId) throw new PlayerCardError('player_not_rateable')
    const names = await directoryNames(tx, [ratee.userId])
    if (!names.has(ratee.userId)) throw new PlayerCardError('player_not_rateable')

    const relation = relationOf(me, ratee)
    const others = await tx
      .select({ rateeUserId: playerRatings.rateeUserId })
      .from(playerRatings)
      .where(
        and(
          eq(playerRatings.matchId, id),
          eq(playerRatings.raterUserId, ctx.userId),
          eq(playerRatings.relation, relation),
          ne(playerRatings.rateeUserId, ratee.userId),
        ),
      )
    const R = rules.ratings
    const cap = relation === 'opponent' ? R.maxOpponents : R.maxTeammates
    if (others.length >= cap) throw new PlayerCardError('rating_cap_reached')

    const [rep] = await tx
      .select({ matches: playerReputations.matchesPlayed })
      .from(playerReputations)
      .where(eq(playerReputations.userId, ctx.userId))
    const scores = Object.fromEntries(PLAYER_ATTRIBUTES.map((a) => [a, input[a] ?? null]))
    const [row] = await tx
      .insert(playerRatings)
      .values({
        matchId: id,
        raterUserId: ctx.userId,
        raterClubId: ctx.clubId,
        rateeUserId: ratee.userId,
        rateeClubId: ratee.clubId,
        relation,
        ...scores,
        raterPriorMatches: rep?.matches ?? 0,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [playerRatings.matchId, playerRatings.raterUserId, playerRatings.rateeUserId],
        set: { ...scores, updatedAt: now },
      })
      .returning()
    await enqueueRatingsRefresh(tx)
    return givenView(row!, ratee.id)
  })
}
