import { randomBytes } from 'node:crypto'
import {
  CancelGameInput,
  GameInput,
  GameUpdateInput,
  JoinGameInput,
  LIVE_PLACE_STATES,
  isLivePlaceState,
  type GameChange,
  type GameEventKind,
  type GameEventView,
  type GamePlaceView,
  type GamePublic,
  type GameView,
  type HostReliability,
  type MyGameItem,
  type MyGamePlace,
  type PlaceState,
} from '@scm/contract'
import { and, asc, desc, eq, gt, inArray, lte, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  gameEvents,
  gamePlaces,
  games,
  organiserPaymentAccounts,
  type GameSlot,
} from '../../db/games-schema'
import { clubs, users } from '../../db/schema'
import { sports } from '../../db/schema-matches'
import { DomainError, type ClubContext, type UserContext } from '../../domain/context'
import { organiserHostReliability } from '../../host-reliability/repository'
import { generateReferenceCode } from '../../matches/domain/reference'
import { buildVietQr } from '../../matches/domain/vietqr'
import { isUniqueViolation } from '../../matches/repository/tx'
import { publishEvent } from '../../notifications/repository/outbox'
import { enqueueStats } from '../../player-card/repository/stats'
import { assertId, notFound } from '../../repositories/guards'
import { placeDistricts } from '../../venue-truth/repository/districts'
import { GameError } from '../domain/errors'
import {
  GAME_RULES,
  bump,
  chooseSlot,
  confirmDeadline,
  freeIn,
  hasPositions,
  hasSides,
  isLateLeave,
  leaveFreeUntil,
  positionOf,
  sideOf,
  slotState,
  slotsFor,
  startReminderAt,
} from '../domain/rules'
import { withGameUser } from './tx'

/*
 * Games individual players join (ADR 0053). Every change locks the game row first
 * (`select ... for update`), then changes places and counters together, so capacity holds
 * under parallel joins and the waitlist moves in order. Player actions run as the player
 * (RLS: own place, places of a game they are a member of); organiser actions as the
 * organiser; sweeps as scm_game_system (sweep.ts). Every exported function has a case in
 * test/games-isolation.int.test.ts.
 */

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

export type GameRow = typeof games.$inferSelect
export type PlaceRow = typeof gamePlaces.$inferSelect
type Actor = 'organiser' | 'player' | 'system'

const TAKEN: readonly PlaceState[] = ['confirmed', 'offered']
const isTaken = (s: PlaceState | null) => s !== null && TAKEN.includes(s)

// ---------------------------------------------------------------------------
// Row helpers shared with the sweep and payments

/** Locks the game row; null when the caller cannot see (or lock) it. */
export async function lockGame(tx: Tx, gameId: string): Promise<GameRow | null> {
  const [g] = await tx.select().from(games).where(eq(games.id, gameId)).for('update')
  return g ?? null
}

/**
 * Moves the counters of `g` (in memory and in the row) for a place going from one state to
 * another in `slot`; null is "no place" (a new place, or a place that is gone).
 */
export async function moveCounters(
  tx: Tx,
  g: GameRow,
  slot: string,
  from: PlaceState | null,
  to: PlaceState | null,
  memberToAdd?: string,
): Promise<void> {
  const count = (s: PlaceState | null, d: number) => {
    if (s === 'confirmed') g.confirmedCount += d
    else if (s === 'offered') g.offeredCount += d
    else if (s === 'waitlisted') g.waitlistCount += d
    else if (s === 'requested') g.requestCount += d
  }
  count(from, -1)
  count(to, 1)
  if (isTaken(from) && !isTaken(to)) g.slotTaken = bump(g.slotTaken, slot, -1)
  if (!isTaken(from) && isTaken(to)) g.slotTaken = bump(g.slotTaken, slot, 1)
  if (memberToAdd && !g.memberIds.includes(memberToAdd)) g.memberIds = [...g.memberIds, memberToAdd]
  await tx
    .update(games)
    .set({
      confirmedCount: g.confirmedCount,
      offeredCount: g.offeredCount,
      waitlistCount: g.waitlistCount,
      requestCount: g.requestCount,
      slotTaken: g.slotTaken,
      memberIds: g.memberIds,
    })
    .where(eq(games.id, g.id))
}

export async function logGameEvent(
  tx: Tx,
  g: GameRow,
  e: {
    kind: GameEventKind
    actor: Actor
    actorUserId: string | null
    at: Date
    place?: Pick<PlaceRow, 'id' | 'displayName'> | null
    late?: boolean
  },
) {
  await tx.insert(gameEvents).values({
    gameId: g.id,
    organiserId: g.organiserId,
    placeId: e.place?.id ?? null,
    kind: e.kind,
    actor: e.actor,
    actorUserId: e.actorUserId,
    playerName: e.place?.displayName ?? null,
    late: e.late ?? false,
    at: e.at,
  })
}

const gameRef = (g: GameRow, userIds: readonly string[]) => ({
  gameId: g.id,
  organiserId: g.organiserId,
  sport: g.sport,
  format: g.format,
  venueName: g.venueName,
  startsAt: g.startsAt.toISOString(),
  endsAt: g.endsAt.toISOString(),
  userIds: [...new Set(userIds)].slice(0, 60),
})

type GameEventCode =
  | 'game.joined'
  | 'game.request_accepted'
  | 'game.waitlist_moved_up'
  | 'game.removed'
  | 'game.changed'
  | 'game.cancelled'
  | 'game.payment_reminder'
  | 'game.starting_soon'

/** One outbox event about a game, addressed to `userIds` (in the caller's transaction). */
export async function publishGameEvent(
  tx: Tx,
  g: GameRow,
  code: GameEventCode,
  extra: Record<string, unknown>,
  userIds: readonly string[],
  dedupeKey: string,
  now: Date,
  actorUserId?: string | null,
) {
  if (userIds.length === 0) return
  await publishEvent(tx, {
    code,
    params: { ...gameRef(g, userIds), ...extra },
    audienceClubIds: [],
    subject: { type: 'game', id: g.id },
    dedupeKey,
    occurredAt: now,
    ...(actorUserId !== undefined ? { actorUserId } : {}),
  } as Parameters<typeof publishEvent>[1])
}

/** Sets a payment reference on a priced place that has none (unique, retried on a clash). */
async function withPaymentRef(
  tx: Tx,
  placeId: string,
  place: Pick<PlaceRow, 'amountDue' | 'paymentRef'>,
) {
  if (place.amountDue <= 0 || place.paymentRef) return place.paymentRef
  for (let attempt = 0; ; attempt++) {
    const ref = generateReferenceCode(undefined, GAME_RULES.referencePrefix)
    try {
      await tx.transaction((sp) =>
        sp.update(gamePlaces).set({ paymentRef: ref }).where(eq(gamePlaces.id, placeId)),
      )
      return ref
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= 4) throw e
    }
  }
}

/**
 * Offers free places to the first in line, slot by slot, while the game is open and has not
 * started: each offer holds the place until its confirm deadline (rules.confirmDeadline).
 * Returns how many players moved up.
 */
export async function moveUpWaitlist(
  tx: Tx,
  g: GameRow,
  now: Date,
  actor: { kind: Actor; userId: string | null },
): Promise<number> {
  if (g.status !== 'open' || now.getTime() >= g.startsAt.getTime()) return 0
  let moved = 0
  for (const slot of g.slots) {
    while (freeIn(g.slots, g.slotTaken, slot.key) > 0) {
      const [next] = await tx
        .select()
        .from(gamePlaces)
        .where(
          and(
            eq(gamePlaces.gameId, g.id),
            eq(gamePlaces.state, 'waitlisted'),
            eq(gamePlaces.slot, slot.key),
          ),
        )
        .orderBy(asc(gamePlaces.queuedAt), asc(gamePlaces.id))
        .limit(1)
        .for('update')
      if (!next) break
      const confirmBy = confirmDeadline(now, g.startsAt)
      await tx
        .update(gamePlaces)
        .set({ state: 'offered', offerExpiresAt: confirmBy })
        .where(eq(gamePlaces.id, next.id))
      await moveCounters(tx, g, slot.key, 'waitlisted', 'offered')
      await logGameEvent(tx, g, {
        kind: 'moved_up',
        actor: actor.kind,
        actorUserId: actor.userId,
        at: now,
        place: next,
      })
      await publishGameEvent(
        tx,
        g,
        'game.waitlist_moved_up',
        { placeId: next.id, confirmBy: confirmBy.toISOString() },
        [next.userId],
        `game.waitlist_moved_up:${next.id}:${confirmBy.getTime()}`,
        now,
        actor.userId,
      )
      moved++
    }
  }
  return moved
}

/** Users who hold or wait for a place (for game.changed / game.cancelled). */
async function liveUserIds(tx: Tx, gameId: string, except?: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: gamePlaces.userId })
    .from(gamePlaces)
    .where(and(eq(gamePlaces.gameId, gameId), inArray(gamePlaces.state, [...LIVE_PLACE_STATES])))
  return [...new Set(rows.map((r) => r.userId))].filter((u) => u !== except)
}

// ---------------------------------------------------------------------------
// Views

/** What a game shows beyond its own row (ADR 0057). */
export type GameExtras = { hostReliability: HostReliability; district: string | null }

export async function gameExtras(
  tx: Tx,
  rows: readonly Pick<GameRow, 'organiserId' | 'venueId' | 'venueAddress'>[],
): Promise<GameExtras[]> {
  const hosts = await organiserHostReliability(
    tx,
    rows.map((g) => g.organiserId),
  )
  const districts = await placeDistricts(
    tx,
    rows.map((g) => ({ venueId: g.venueId, address: g.venueAddress })),
  )
  return rows.map((g, i) => ({
    hostReliability: hosts.get(g.organiserId)!,
    district: districts[i] ?? null,
  }))
}

function toPublic(g: GameRow, x: GameExtras): GamePublic {
  const taken = g.confirmedCount + g.offeredCount
  const location =
    g.venueLat !== null && g.venueLng !== null ? { lat: g.venueLat, lng: g.venueLng } : null
  const slots = g.slots as GameSlot[]
  return {
    id: g.id,
    status: g.status,
    slotState: slotState({
      status: g.status,
      capacity: g.capacity,
      taken,
      waitlisted: g.waitlistCount,
    }),
    organiserName: g.organiserName,
    hostReliability: x.hostReliability,
    club: g.clubId && g.clubName ? { id: g.clubId, name: g.clubName } : null,
    sport: g.sport,
    format: g.format,
    venue: {
      venueId: g.venueId,
      name: g.venueName,
      address: g.venueAddress,
      district: x.district,
      location,
    },
    startsAt: g.startsAt.toISOString(),
    endsAt: g.endsAt.toISOString(),
    levelMin: g.levelMin,
    levelMax: g.levelMax,
    genderMix: g.genderMix,
    amenities: g.amenities,
    capacity: g.capacity,
    taken,
    placesLeft: Math.max(0, g.capacity - taken),
    waitlisted: g.waitlistCount,
    positions: hasPositions(slots)
      ? slots.map((s) => ({
          position: positionOf(s.key)!,
          capacity: s.capacity,
          taken: g.slotTaken[s.key] ?? 0,
        }))
      : null,
    sides: hasSides(slots)
      ? slots.map((s) => ({
          side: sideOf(s.key)!,
          capacity: s.capacity,
          taken: g.slotTaken[s.key] ?? 0,
        }))
      : null,
    pricePerPerson: g.pricePerPerson,
    joinMode: g.joinMode,
    leaveCutoffHours: g.leaveCutoffHours,
    leaveFreeUntil: leaveFreeUntil(g).toISOString(),
    visibility: g.visibility,
    note: g.note,
    postedAt: g.createdAt.toISOString(),
  }
}
export { toPublic as gamePublicView }

/** 1-based place in line per waitlisted place (within its slot, by queue time). */
function waitlistRanks(places: readonly PlaceRow[]): Map<string, number> {
  const out = new Map<string, number>()
  const bySlot = new Map<string, PlaceRow[]>()
  for (const p of places.filter((x) => x.state === 'waitlisted')) {
    bySlot.set(p.slot, [...(bySlot.get(p.slot) ?? []), p])
  }
  for (const list of bySlot.values()) {
    list
      .sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime() || (a.id < b.id ? -1 : 1))
      .forEach((p, i) => out.set(p.id, i + 1))
  }
  return out
}

function placeView(
  p: PlaceRow,
  ranks: ReadonlyMap<string, number>,
  showPaid: boolean,
): GamePlaceView {
  return {
    id: p.id,
    displayName: p.displayName,
    state: p.state,
    position: positionOf(p.slot),
    side: sideOf(p.slot),
    waitlistPosition: ranks.get(p.id) ?? null,
    offerExpiresAt: p.offerExpiresAt?.toISOString() ?? null,
    late: p.late,
    joinedAt: p.queuedAt.toISOString(),
    isOrganiser: p.isOrganiser,
    paid: showPaid && p.amountDue > 0 ? p.paidAt !== null : null,
  }
}

const OWES: readonly PlaceState[] = ['confirmed', 'offered', 'no_show']

function myPlaceView(g: GameRow, p: PlaceRow, ranks: ReadonlyMap<string, number>): MyGamePlace {
  const owes = p.amountDue > 0 && p.paidAt === null && OWES.includes(p.state)
  const payee =
    owes && g.payeeBankBin && g.payeeAccountNumber && g.payeeAccountName
      ? {
          bankBin: g.payeeBankBin,
          accountNumber: g.payeeAccountNumber,
          accountName: g.payeeAccountName,
        }
      : null
  return {
    ...placeView(p, ranks, true),
    amountDue: p.amountDue,
    paidAt: p.paidAt?.toISOString() ?? null,
    paymentRef: p.paymentRef,
    payee,
    vietQr:
      payee && p.paymentRef
        ? buildVietQr({
            bankBin: payee.bankBin,
            accountNumber: payee.accountNumber,
            amount: p.amountDue,
            purpose: p.paymentRef,
          })
        : null,
  }
}

/** The viewer's current place: a live one, else the latest. */
const pickOwn = (rows: readonly PlaceRow[]) =>
  rows.find((r) => isLivePlaceState(r.state)) ??
  [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ??
  null

/** The game as `userId` sees it, inside the caller's transaction. */
export async function buildGameView(tx: Tx, g: GameRow, userId: string): Promise<GameView> {
  const organiser = g.organiserId === userId
  const own = await tx
    .select()
    .from(gamePlaces)
    .where(and(eq(gamePlaces.gameId, g.id), eq(gamePlaces.userId, userId)))
  const mine = pickOwn(own)
  const live = mine !== null && isLivePlaceState(mine.state)
  const visible: PlaceRow[] = organiser
    ? await tx
        .select()
        .from(gamePlaces)
        .where(eq(gamePlaces.gameId, g.id))
        .orderBy(asc(gamePlaces.queuedAt), asc(gamePlaces.id))
    : live
      ? await tx
          .select()
          .from(gamePlaces)
          .where(
            and(
              eq(gamePlaces.gameId, g.id),
              inArray(gamePlaces.state, ['confirmed', 'offered', 'waitlisted']),
            ),
          )
          .orderBy(asc(gamePlaces.queuedAt), asc(gamePlaces.id))
      : []
  // Organisers and live players see the whole line, so ranks are exact.
  const ranks = waitlistRanks(visible)
  let events: GameEventView[] = []
  let autoPaymentMatching = false
  if (organiser) {
    const rows = await tx
      .select()
      .from(gameEvents)
      .where(eq(gameEvents.gameId, g.id))
      .orderBy(desc(gameEvents.at), desc(gameEvents.id))
      .limit(50)
    events = rows.map((e) => ({
      id: e.id,
      kind: e.kind,
      at: e.at.toISOString(),
      playerName: e.playerName,
      by: e.actor,
      late: e.late,
    }))
    const [acc] = await tx
      .select({ key: organiserPaymentAccounts.sepayKeyHash })
      .from(organiserPaymentAccounts)
      .where(eq(organiserPaymentAccounts.userId, userId))
    autoPaymentMatching = !!acc?.key
  }
  const [extras] = await gameExtras(tx, [g])
  return {
    ...toPublic(g, extras!),
    viewerRole: organiser ? 'organiser' : mine ? 'player' : 'visitor',
    shareToken: organiser || live ? g.shareToken : null,
    myPlace: mine ? myPlaceView(g, mine, ranks) : null,
    places: visible.filter((p) => p.userId !== userId).map((p) => placeView(p, ranks, organiser)),
    events,
    autoPaymentMatching,
  }
}

// ---------------------------------------------------------------------------
// Validation

function parse<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  v: unknown,
): T {
  const r = schema.safeParse(v)
  if (!r.success) throw new DomainError('validation_failed', 'Invalid game data')
  return r.data as T
}

const SHARE_TOKEN = /^[A-Za-z0-9_-]{16,64}$/

async function checkSport(tx: Tx, sport: string, format: string) {
  const [row] = await tx.select().from(sports).where(eq(sports.id, sport))
  if (!row || !row.active) throw new GameError('sport_not_supported')
  if (!row.formats.includes(format)) throw new GameError('format_not_supported')
}

async function userName(tx: Tx, userId: string): Promise<string> {
  const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, userId))
  if (!u) throw notFound('User')
  return u.name.trim().slice(0, 100) || 'Player'
}

function assertTimes(startsAt: Date, endsAt: Date, now: Date) {
  if (startsAt.getTime() <= now.getTime()) {
    throw new DomainError('validation_failed', 'A game starts in the future')
  }
  if (startsAt.getTime() > now.getTime() + 60 * DAY_MS) {
    throw new DomainError('validation_failed', 'A game opens at most 60 days ahead')
  }
  if (
    endsAt.getTime() <= startsAt.getTime() ||
    endsAt.getTime() - startsAt.getTime() > 6 * HOUR_MS
  ) {
    throw new DomainError('validation_failed', 'A game lasts more than 0 and at most 6 hours')
  }
}

function assertOpenForChange(g: GameRow) {
  if (g.status === 'played' || g.status === 'cancelled') throw new GameError('game_finished')
}

function assertOrganiser(g: GameRow, userId: string) {
  if (g.organiserId !== userId) throw new GameError('not_organiser')
}

// ---------------------------------------------------------------------------
// Organiser: create and change

/**
 * Opens a game. Posting for a club takes that club's admin context; a priced game snapshots
 * the organiser's receiving account (players pay there directly, ADR 0022).
 */
export async function createGame(
  db: Database,
  actor: UserContext | ClubContext,
  raw: GameInput,
  now: Date = new Date(),
): Promise<GameView> {
  const input = parse<ReturnType<typeof GameInput.parse>>(GameInput, raw)
  const club = input.clubId ?? null
  if (club) {
    const ctx = actor as Partial<ClubContext>
    if (ctx.clubId !== club) throw notFound('Club')
    if (ctx.role !== 'admin') throw new DomainError('forbidden', 'Club admin role required')
  }
  const startsAt = new Date(input.startsAt)
  const endsAt = new Date(input.endsAt)
  assertTimes(startsAt, endsAt, now)
  if (input.venueId) assertId(input.venueId, 'Venue')
  return withGameUser(db, { userId: actor.userId, clubId: club }, async (tx) => {
    await checkSport(tx, input.sport, input.format)
    let payee: { bankBin: string; accountNumber: string; accountName: string } | null = null
    if (input.pricePerPerson > 0) {
      const [acc] = await tx
        .select()
        .from(organiserPaymentAccounts)
        .where(eq(organiserPaymentAccounts.userId, actor.userId))
      if (!acc) throw new GameError('payment_account_required')
      payee = {
        bankBin: acc.bankBin,
        accountNumber: acc.accountNumber,
        accountName: acc.accountName,
      }
    }
    let clubName: string | null = null
    if (club) {
      const [c] = await tx.select({ name: clubs.name }).from(clubs).where(eq(clubs.id, club))
      if (!c) throw notFound('Club')
      clubName = c.name
    }
    const organiserName = await userName(tx, actor.userId)
    const slots = slotsFor(input.format, input.capacity, input.positions)
    const [g] = await tx
      .insert(games)
      .values({
        organiserId: actor.userId,
        organiserName,
        clubId: club,
        clubName,
        visibility: input.visibility,
        shareToken: randomBytes(16).toString('base64url'),
        venueId: input.venueId ?? null,
        venueName: input.venueName,
        venueAddress: input.venueAddress ?? null,
        venueLat: input.venueLocation?.lat ?? null,
        venueLng: input.venueLocation?.lng ?? null,
        startsAt,
        endsAt,
        sport: input.sport,
        format: input.format,
        levelMin: input.levelMin,
        levelMax: input.levelMax,
        genderMix: input.genderMix ?? null,
        amenities: input.amenities,
        capacity: input.capacity,
        slots,
        pricePerPerson: input.pricePerPerson,
        joinMode: input.joinMode,
        leaveCutoffHours: input.leaveCutoffHours,
        note: input.note ?? null,
        payeeBankBin: payee?.bankBin ?? null,
        payeeAccountNumber: payee?.accountNumber ?? null,
        payeeAccountName: payee?.accountName ?? null,
        reminderAt: startReminderAt(startsAt, now),
        createdAt: now,
      })
      .returning()
    const game = g!
    await logGameEvent(tx, game, {
      kind: 'created',
      actor: 'organiser',
      actorUserId: actor.userId,
      at: now,
    })
    if (input.organiserPlays) {
      const choice = chooseSlot(slots, game.slotTaken, {
        position: input.positions?.[0]?.position ?? null,
        side: slots.some((s) => s.key === 'side1') ? 1 : null,
      })
      const slot = choice.ok ? choice.slot : '*'
      const [p] = await tx
        .insert(gamePlaces)
        .values({
          gameId: game.id,
          organiserId: game.organiserId,
          userId: actor.userId,
          displayName: organiserName,
          state: 'confirmed',
          slot,
          queuedAt: now,
          confirmedAt: now,
          isOrganiser: true,
          amountDue: 0,
        })
        .returning()
      await moveCounters(tx, game, slot, null, 'confirmed', actor.userId)
      await logGameEvent(tx, game, {
        kind: 'joined',
        actor: 'organiser',
        actorUserId: actor.userId,
        at: now,
        place: p,
      })
    }
    return buildGameView(tx, game, actor.userId)
  })
}

/** Changes time, venue or terms; players holding or waiting for a place hear about it. */
export async function updateGame(
  db: Database,
  user: UserContext,
  gameId: string,
  raw: GameUpdateInput,
  now: Date = new Date(),
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  const input = parse<ReturnType<typeof GameUpdateInput.parse>>(GameUpdateInput, raw)
  return withGameUser(db, user, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    assertOrganiser(g, user.userId)
    assertOpenForChange(g)
    const changes = new Set<GameChange>()
    const set: Partial<typeof games.$inferInsert> = {}
    if (input.startsAt !== undefined || input.endsAt !== undefined) {
      const startsAt = input.startsAt ? new Date(input.startsAt) : g.startsAt
      const endsAt = input.endsAt ? new Date(input.endsAt) : g.endsAt
      if (startsAt.getTime() !== g.startsAt.getTime() || endsAt.getTime() !== g.endsAt.getTime()) {
        if (now.getTime() >= g.startsAt.getTime()) throw new GameError('game_started')
        assertTimes(startsAt, endsAt, now)
        Object.assign(set, { startsAt, endsAt })
        if (startsAt.getTime() !== g.startsAt.getTime()) {
          set.reminderAt = startReminderAt(startsAt, now)
        }
        changes.add('time')
      }
    }
    if (
      input.venueName !== undefined ||
      input.venueId !== undefined ||
      input.venueAddress !== undefined ||
      input.venueLocation !== undefined
    ) {
      if (input.venueId) assertId(input.venueId, 'Venue')
      Object.assign(set, {
        ...(input.venueName !== undefined ? { venueName: input.venueName } : {}),
        ...(input.venueId !== undefined ? { venueId: input.venueId ?? null } : {}),
        ...(input.venueAddress !== undefined ? { venueAddress: input.venueAddress ?? null } : {}),
        ...(input.venueLocation !== undefined
          ? {
              venueLat: input.venueLocation?.lat ?? null,
              venueLng: input.venueLocation?.lng ?? null,
            }
          : {}),
      })
      changes.add('venue')
    }
    let grew = false
    if (input.capacity !== undefined && input.capacity !== g.capacity) {
      const slots = g.slots as GameSlot[]
      if (slots.length !== 1 || slots[0]!.key !== '*') {
        throw new DomainError('validation_failed', 'Capacity follows the positions or sides')
      }
      if (input.capacity < g.confirmedCount + g.offeredCount) {
        throw new GameError('capacity_below_taken')
      }
      grew = input.capacity > g.capacity
      Object.assign(set, {
        capacity: input.capacity,
        slots: [{ key: '*', capacity: input.capacity }],
      })
      changes.add('capacity')
    }
    if (input.joinMode !== undefined && input.joinMode !== g.joinMode) {
      set.joinMode = input.joinMode
      changes.add('join_mode')
    }
    if (input.leaveCutoffHours !== undefined && input.leaveCutoffHours !== g.leaveCutoffHours) {
      set.leaveCutoffHours = input.leaveCutoffHours
      changes.add('leave_cutoff')
    }
    if (input.levelMin !== undefined || input.levelMax !== undefined) {
      const levelMin = input.levelMin ?? g.levelMin
      const levelMax = input.levelMax ?? g.levelMax
      if (levelMin > levelMax) throw new DomainError('validation_failed', 'levelMin > levelMax')
      if (levelMin !== g.levelMin || levelMax !== g.levelMax) {
        Object.assign(set, { levelMin, levelMax })
        changes.add('level')
      }
    }
    if (input.note !== undefined && (input.note ?? null) !== g.note) {
      set.note = input.note ?? null
      changes.add('note')
    }
    if (changes.size === 0) return buildGameView(tx, g, user.userId)
    const [updated] = await tx.update(games).set(set).where(eq(games.id, g.id)).returning()
    const next = updated!
    await logGameEvent(tx, next, {
      kind: 'changed',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
    })
    if (grew) await moveUpWaitlist(tx, next, now, { kind: 'organiser', userId: user.userId })
    const list = [...changes].sort()
    await publishGameEvent(
      tx,
      next,
      'game.changed',
      { changes: list },
      await liveUserIds(tx, next.id, user.userId),
      `game.changed:${next.id}:${now.getTime()}:${list.join(',')}`,
      now,
    )
    return buildGameView(tx, next, user.userId)
  })
}

// ---------------------------------------------------------------------------
// Anyone who can see the game

export async function getGame(
  db: Database,
  user: UserContext,
  gameId: string,
  opts: { shareToken?: string | null; clubId?: string | null } = {},
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  const shareToken = opts.shareToken && SHARE_TOKEN.test(opts.shareToken) ? opts.shareToken : null
  return withGameUser(db, { userId: user.userId, shareToken, clubId: opts.clubId }, async (tx) => {
    const [g] = await tx.select().from(games).where(eq(games.id, id))
    if (!g) throw notFound('Game')
    return buildGameView(tx, g, user.userId)
  })
}

// ---------------------------------------------------------------------------
// Players

/**
 * Takes a place: in instant mode a free place is confirmed at once, a full game puts the
 * player on its waitlist; in request mode the organiser decides. The organiser's own place
 * is always confirmed. An unlisted game is joined with its share token.
 */
export async function joinGame(
  db: Database,
  user: UserContext,
  gameId: string,
  raw: JoinGameInput = {},
  now: Date = new Date(),
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  const input = parse<ReturnType<typeof JoinGameInput.parse>>(JoinGameInput, raw)
  const shareToken =
    input.shareToken && SHARE_TOKEN.test(input.shareToken) ? input.shareToken : null
  return withGameUser(db, { userId: user.userId, shareToken }, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    if (g.status !== 'open') {
      throw new GameError(g.status === 'locked' ? 'game_not_open' : 'game_finished')
    }
    if (now.getTime() >= g.startsAt.getTime()) throw new GameError('game_started')
    const [already] = await tx
      .select({ id: gamePlaces.id })
      .from(gamePlaces)
      .where(
        and(
          eq(gamePlaces.gameId, g.id),
          eq(gamePlaces.userId, user.userId),
          inArray(gamePlaces.state, [...LIVE_PLACE_STATES]),
        ),
      )
    if (already) throw new GameError('already_in_game')
    const slots = g.slots as GameSlot[]
    const choice = chooseSlot(slots, g.slotTaken, input)
    if (!choice.ok) throw new GameError(choice.code)
    const isOrganiser = g.organiserId === user.userId
    const state: PlaceState =
      g.joinMode === 'request' && !isOrganiser
        ? 'requested'
        : freeIn(slots, g.slotTaken, choice.slot) > 0
          ? 'confirmed'
          : 'waitlisted'
    const displayName = await userName(tx, user.userId)
    let place: PlaceRow
    try {
      const [p] = await tx
        .insert(gamePlaces)
        .values({
          gameId: g.id,
          organiserId: g.organiserId,
          userId: user.userId,
          displayName,
          state,
          slot: choice.slot,
          queuedAt: now,
          confirmedAt: state === 'confirmed' ? now : null,
          isOrganiser,
          amountDue: isOrganiser ? 0 : g.pricePerPerson,
        })
        .returning()
      place = p!
    } catch (e) {
      if (isUniqueViolation(e)) throw new GameError('already_in_game')
      throw e
    }
    if (state === 'confirmed') place.paymentRef = await withPaymentRef(tx, place.id, place)
    await moveCounters(tx, g, choice.slot, null, state, user.userId)
    await logGameEvent(tx, g, {
      kind: state === 'confirmed' ? 'joined' : state,
      actor: isOrganiser ? 'organiser' : 'player',
      actorUserId: user.userId,
      at: now,
      place,
    })
    if (!isOrganiser) {
      await publishGameEvent(
        tx,
        g,
        'game.joined',
        { placeId: place.id, playerName: displayName, outcome: state },
        [g.organiserId],
        `game.joined:${place.id}`,
        now,
      )
    }
    return buildGameView(tx, g, user.userId)
  })
}

async function ownLivePlace(tx: Tx, gameId: string, userId: string): Promise<PlaceRow | null> {
  const [p] = await tx
    .select()
    .from(gamePlaces)
    .where(
      and(
        eq(gamePlaces.gameId, gameId),
        eq(gamePlaces.userId, userId),
        inArray(gamePlaces.state, [...LIVE_PLACE_STATES]),
      ),
    )
    .for('update')
  return p ?? null
}

/**
 * Leaves a place, a move-up offer, a request or the waitlist. Leaving a place after the leave
 * cut-off is a late leave: it counts on the player's reliability (owner decision 2: no money).
 * A freed place goes to the first in line.
 */
export async function leaveGame(
  db: Database,
  user: UserContext,
  gameId: string,
  now: Date = new Date(),
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  return withGameUser(db, user, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    assertOpenForChange(g)
    if (now.getTime() >= g.startsAt.getTime()) throw new GameError('game_started')
    const place = await ownLivePlace(tx, g.id, user.userId)
    if (!place) throw new GameError('not_in_game')
    const late = isTaken(place.state) && !place.isOrganiser && isLateLeave(g, now)
    await tx
      .update(gamePlaces)
      .set({ state: 'left', endedAt: now, late, offerExpiresAt: null })
      .where(eq(gamePlaces.id, place.id))
    await moveCounters(tx, g, place.slot, place.state, 'left')
    await logGameEvent(tx, g, {
      kind: 'left',
      actor: place.isOrganiser ? 'organiser' : 'player',
      actorUserId: user.userId,
      at: now,
      place,
      late,
    })
    if (late) await enqueueStats(tx, 'player', [user.userId])
    if (isTaken(place.state)) {
      await moveUpWaitlist(tx, g, now, { kind: 'player', userId: user.userId })
    }
    return buildGameView(tx, g, user.userId)
  })
}

/** Confirms a place offered from the waitlist, before its deadline and kick-off. */
export async function confirmGamePlace(
  db: Database,
  user: UserContext,
  gameId: string,
  now: Date = new Date(),
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  return withGameUser(db, user, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    assertOpenForChange(g)
    if (now.getTime() >= g.startsAt.getTime()) throw new GameError('game_started')
    const place = await ownLivePlace(tx, g.id, user.userId)
    if (!place || place.state !== 'offered') throw new GameError('no_offer')
    if (place.offerExpiresAt && place.offerExpiresAt.getTime() <= now.getTime()) {
      throw new GameError('offer_expired')
    }
    await tx
      .update(gamePlaces)
      .set({ state: 'confirmed', confirmedAt: now, offerExpiresAt: null })
      .where(eq(gamePlaces.id, place.id))
    await withPaymentRef(tx, place.id, place)
    await moveCounters(tx, g, place.slot, 'offered', 'confirmed')
    await logGameEvent(tx, g, {
      kind: 'confirmed',
      actor: 'player',
      actorUserId: user.userId,
      at: now,
      place,
    })
    await publishGameEvent(
      tx,
      g,
      'game.joined',
      { placeId: place.id, playerName: place.displayName, outcome: 'confirmed' },
      [g.organiserId],
      `game.joined:${place.id}:confirmed`,
      now,
    )
    return buildGameView(tx, g, user.userId)
  })
}

// ---------------------------------------------------------------------------
// Organiser: places

async function organiserPlace(
  tx: Tx,
  user: UserContext,
  gameId: string,
  placeId: string,
): Promise<{ g: GameRow; place: PlaceRow }> {
  const g = await lockGame(tx, gameId)
  if (!g) throw notFound('Game')
  assertOrganiser(g, user.userId)
  const [place] = await tx
    .select()
    .from(gamePlaces)
    .where(and(eq(gamePlaces.id, placeId), eq(gamePlaces.gameId, g.id)))
    .for('update')
  if (!place) throw notFound('Place')
  return { g, place }
}

/** Accepts a request: a free place is confirmed, otherwise the player joins the waitlist. */
export async function acceptGamePlace(
  db: Database,
  user: UserContext,
  gameId: string,
  placeId: string,
  now: Date = new Date(),
): Promise<GameView> {
  const gid = assertId(gameId, 'Game')
  const pid = assertId(placeId, 'Place')
  return withGameUser(db, user, async (tx) => {
    const { g, place } = await organiserPlace(tx, user, gid, pid)
    assertOpenForChange(g)
    if (now.getTime() >= g.startsAt.getTime()) throw new GameError('game_started')
    if (place.state !== 'requested') throw new GameError('place_not_requested')
    const to: PlaceState =
      freeIn(g.slots as GameSlot[], g.slotTaken, place.slot) > 0 && g.status === 'open'
        ? 'confirmed'
        : 'waitlisted'
    await tx
      .update(gamePlaces)
      .set({ state: to, confirmedAt: to === 'confirmed' ? now : null })
      .where(eq(gamePlaces.id, place.id))
    if (to === 'confirmed') await withPaymentRef(tx, place.id, place)
    await moveCounters(tx, g, place.slot, 'requested', to)
    await logGameEvent(tx, g, {
      kind: to === 'confirmed' ? 'accepted' : 'waitlisted',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
      place,
    })
    await publishGameEvent(
      tx,
      g,
      'game.request_accepted',
      { placeId: place.id, outcome: to },
      [place.userId],
      `game.request_accepted:${place.id}`,
      now,
    )
    return buildGameView(tx, g, user.userId)
  })
}

/** Removes a player (or turns a request down); a freed place goes to the first in line. */
export async function removeGamePlace(
  db: Database,
  user: UserContext,
  gameId: string,
  placeId: string,
  now: Date = new Date(),
): Promise<GameView> {
  const gid = assertId(gameId, 'Game')
  const pid = assertId(placeId, 'Place')
  return withGameUser(db, user, async (tx) => {
    const { g, place } = await organiserPlace(tx, user, gid, pid)
    assertOpenForChange(g)
    if (!isLivePlaceState(place.state)) throw new GameError('place_not_live')
    const wasRequest = place.state === 'requested'
    const to: PlaceState = wasRequest ? 'declined' : 'removed'
    await tx
      .update(gamePlaces)
      .set({ state: to, endedAt: now, offerExpiresAt: null })
      .where(eq(gamePlaces.id, place.id))
    await moveCounters(tx, g, place.slot, place.state, to)
    await logGameEvent(tx, g, {
      kind: wasRequest ? 'declined' : 'removed',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
      place,
    })
    if (place.userId !== user.userId) {
      await publishGameEvent(
        tx,
        g,
        'game.removed',
        { placeId: place.id, wasRequest },
        [place.userId],
        `game.removed:${place.id}`,
        now,
      )
    }
    if (isTaken(place.state)) {
      await moveUpWaitlist(tx, g, now, { kind: 'organiser', userId: user.userId })
    }
    return buildGameView(tx, g, user.userId)
  })
}

/** Marks a confirmed (or no-show) place paid or unpaid: the organiser saw the transfer. */
export async function setGamePlacePaid(
  db: Database,
  user: UserContext,
  gameId: string,
  placeId: string,
  paid: boolean,
  now: Date = new Date(),
): Promise<GameView> {
  const gid = assertId(gameId, 'Game')
  const pid = assertId(placeId, 'Place')
  if (typeof paid !== 'boolean') throw new DomainError('validation_failed', 'paid is a boolean')
  return withGameUser(db, user, async (tx) => {
    const { g, place } = await organiserPlace(tx, user, gid, pid)
    if (g.status === 'cancelled') throw new GameError('game_finished')
    if (place.state !== 'confirmed' && place.state !== 'no_show') {
      throw new GameError('place_not_confirmed')
    }
    if ((place.paidAt !== null) !== paid) {
      await tx
        .update(gamePlaces)
        .set(paid ? { paidAt: now, paidBy: 'organiser' } : { paidAt: null, paidBy: null })
        .where(eq(gamePlaces.id, place.id))
      await logGameEvent(tx, g, {
        kind: paid ? 'paid' : 'unpaid',
        actor: 'organiser',
        actorUserId: user.userId,
        at: now,
        place,
      })
    }
    return buildGameView(tx, g, user.userId)
  })
}

/** After kick-off (and up to 48 h after the end), marks a confirmed player as a no-show. */
export async function markGameNoShow(
  db: Database,
  user: UserContext,
  gameId: string,
  placeId: string,
  now: Date = new Date(),
): Promise<GameView> {
  const gid = assertId(gameId, 'Game')
  const pid = assertId(placeId, 'Place')
  return withGameUser(db, user, async (tx) => {
    const { g, place } = await organiserPlace(tx, user, gid, pid)
    if (g.status === 'cancelled') throw new GameError('game_finished')
    if (now.getTime() < g.startsAt.getTime()) throw new GameError('game_not_started')
    if (now.getTime() > g.endsAt.getTime() + GAME_RULES.noShowWindowHours * HOUR_MS) {
      throw new GameError('game_finished')
    }
    if (place.state !== 'confirmed') throw new GameError('place_not_confirmed')
    await tx
      .update(gamePlaces)
      .set({ state: 'no_show', endedAt: now })
      .where(eq(gamePlaces.id, place.id))
    await moveCounters(tx, g, place.slot, 'confirmed', 'no_show')
    await logGameEvent(tx, g, {
      kind: 'no_show',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
      place,
    })
    if (!place.isOrganiser) await enqueueStats(tx, 'player', [place.userId])
    return buildGameView(tx, g, user.userId)
  })
}

// ---------------------------------------------------------------------------
// Organiser: the game

export async function lockGameLineup(
  db: Database,
  user: UserContext,
  gameId: string,
  now: Date = new Date(),
): Promise<GameView> {
  return setStatus(db, user, gameId, 'lock', now)
}

export async function unlockGameLineup(
  db: Database,
  user: UserContext,
  gameId: string,
  now: Date = new Date(),
): Promise<GameView> {
  return setStatus(db, user, gameId, 'unlock', now)
}

async function setStatus(
  db: Database,
  user: UserContext,
  gameId: string,
  action: 'lock' | 'unlock',
  now: Date,
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  return withGameUser(db, user, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    assertOrganiser(g, user.userId)
    assertOpenForChange(g)
    const from = action === 'lock' ? 'open' : 'locked'
    if (g.status !== from) throw new GameError('game_not_open')
    if (action === 'unlock' && now.getTime() >= g.startsAt.getTime()) {
      throw new GameError('game_started')
    }
    const [next] = await tx
      .update(games)
      .set(
        action === 'lock'
          ? { status: 'locked', lockedAt: now }
          : { status: 'open', lockedAt: null },
      )
      .where(eq(games.id, g.id))
      .returning()
    const row = next!
    await logGameEvent(tx, row, {
      kind: action === 'lock' ? 'locked' : 'unlocked',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
    })
    if (action === 'unlock') {
      await moveUpWaitlist(tx, row, now, { kind: 'organiser', userId: user.userId })
    }
    return buildGameView(tx, row, user.userId)
  })
}

/** Cancels the game; everyone holding or waiting for a place hears about it. */
export async function cancelGame(
  db: Database,
  user: UserContext,
  gameId: string,
  raw: { note?: string | null } = {},
  now: Date = new Date(),
): Promise<GameView> {
  const id = assertId(gameId, 'Game')
  const input = parse<ReturnType<typeof CancelGameInput.parse>>(CancelGameInput, raw)
  return withGameUser(db, user, async (tx) => {
    const g = await lockGame(tx, id)
    if (!g) throw notFound('Game')
    assertOrganiser(g, user.userId)
    assertOpenForChange(g)
    const [next] = await tx
      .update(games)
      .set({ status: 'cancelled', cancelledAt: now, cancelNote: input.note ?? null })
      .where(eq(games.id, g.id))
      .returning()
    const row = next!
    await logGameEvent(tx, row, {
      kind: 'cancelled',
      actor: 'organiser',
      actorUserId: user.userId,
      at: now,
    })
    // A late leave from a cancelled game no longer counts: recompute those players.
    const late = await tx
      .select({ userId: gamePlaces.userId })
      .from(gamePlaces)
      .where(and(eq(gamePlaces.gameId, g.id), eq(gamePlaces.late, true)))
    await enqueueStats(
      tx,
      'player',
      late.map((r) => r.userId),
    )
    await publishGameEvent(
      tx,
      row,
      'game.cancelled',
      {},
      await liveUserIds(tx, g.id, user.userId),
      `game.cancelled:${g.id}`,
      now,
    )
    return buildGameView(tx, row, user.userId)
  })
}

// ---------------------------------------------------------------------------
// Lists

/**
 * The caller's games: organised, or with a place (held, waited for, or ended). Active: open or
 * locked and not over, soonest first; past: the rest, latest first.
 */
export async function listMyGames(
  db: Database,
  user: UserContext,
  opts: { scope?: 'active' | 'past'; now?: Date; limit?: number } = {},
): Promise<{ items: MyGameItem[] }> {
  const now = opts.now ?? new Date()
  const scope = opts.scope ?? 'active'
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100)
  return withGameUser(db, user, async (tx) => {
    const mine = or(
      eq(games.organiserId, user.userId),
      sql`${user.userId}::uuid = any(${games.memberIds})`,
    )
    const active = and(inArray(games.status, ['open', 'locked']), gt(games.endsAt, now))
    const rows = await tx
      .select()
      .from(games)
      .where(and(mine, scope === 'active' ? active : sql`not (${active})`))
      .orderBy(scope === 'active' ? asc(games.startsAt) : desc(games.startsAt), asc(games.id))
      .limit(limit)
    if (rows.length === 0) return { items: [] }
    const ids = rows.map((g) => g.id)
    const own = await tx
      .select()
      .from(gamePlaces)
      .where(and(inArray(gamePlaces.gameId, ids), eq(gamePlaces.userId, user.userId)))
    const organised = rows.filter((g) => g.organiserId === user.userId).map((g) => g.id)
    const unpaidRows =
      organised.length === 0
        ? []
        : await tx
            .select({ gameId: gamePlaces.gameId, n: sql<number>`count(*)::int` })
            .from(gamePlaces)
            .where(
              and(
                inArray(gamePlaces.gameId, organised),
                eq(gamePlaces.state, 'confirmed'),
                gt(gamePlaces.amountDue, 0),
                sql`${gamePlaces.paidAt} is null`,
              ),
            )
            .groupBy(gamePlaces.gameId)
    const unpaid = new Map(unpaidRows.map((r) => [r.gameId, Number(r.n)]))
    const extras = await gameExtras(tx, rows)
    const items = rows.map((g, i): MyGameItem => {
      const place = pickOwn(own.filter((p) => p.gameId === g.id))
      const organiser = g.organiserId === user.userId
      return {
        game: toPublic(g, extras[i]!),
        role: organiser ? 'organiser' : 'player',
        myPlace: place ? placeView(place, new Map(), true) : null,
        pendingRequests: organiser ? g.requestCount : 0,
        unpaid: organiser ? (unpaid.get(g.id) ?? 0) : 0,
      }
    })
    // A waitlisted player's place in line (members may read the waitlist).
    for (const it of items) {
      const p = it.myPlace
      if (!p || p.state !== 'waitlisted') continue
      const waiting = own.find((x) => x.gameId === it.game.id && x.state === 'waitlisted')
      if (!waiting) continue
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(gamePlaces)
        .where(
          and(
            eq(gamePlaces.gameId, it.game.id),
            eq(gamePlaces.state, 'waitlisted'),
            eq(gamePlaces.slot, waiting.slot),
            or(
              sql`${gamePlaces.queuedAt} < ${waiting.queuedAt.toISOString()}::timestamptz`,
              and(eq(gamePlaces.queuedAt, waiting.queuedAt), lte(gamePlaces.id, waiting.id)),
            ),
          ),
        )
      p.waitlistPosition = Number(r?.n ?? 1)
    }
    return { items }
  })
}

/** Games posted for a club, as its members see them (soonest first, not yet over). */
export async function listClubGames(
  db: Database,
  ctx: ClubContext,
  opts: { now?: Date; limit?: number } = {},
): Promise<{ items: GamePublic[] }> {
  const now = opts.now ?? new Date()
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100)
  return withGameUser(db, { userId: ctx.userId, clubId: ctx.clubId }, async (tx) => {
    const rows = await tx
      .select()
      .from(games)
      .where(and(eq(games.clubId, ctx.clubId), gt(games.endsAt, now)))
      .orderBy(asc(games.startsAt), asc(games.id))
      .limit(limit)
    const extras = await gameExtras(tx, rows)
    return { items: rows.map((g, i) => toPublic(g, extras[i]!)) }
  })
}
