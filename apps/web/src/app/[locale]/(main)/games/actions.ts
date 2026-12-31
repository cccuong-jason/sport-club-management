'use server'

import { revalidatePath } from 'next/cache'
import {
  acceptGamePlace,
  acceptMatchPost,
  cancelGame,
  confirmGamePlace,
  createGame,
  getOrganiserPaymentAccount,
  joinGame,
  leaveGame,
  lockGameLineup,
  markGameNoShow,
  removeGamePlace,
  setGamePlacePaid,
  setOrganiserPaymentAccount,
  unlockGameLineup,
  updateGame,
  DomainError,
} from '@scm/core'
import { GAME_POSITIONS, type GameInput, type GamePosition } from '@scm/contract'
import { fail, personAction, str, type ActionResult } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { loadVenueBySlug } from '@/lib/server/listed-venue'
import { requireSession } from '@/lib/server/session'
import { opsConfig } from '@/lib/server/staff'

/*
 * Server actions for games individual players join (ADR 0053), and what a match card does
 * (ADR 0051, card v5): a game is joined as the signed-in person; a match post is accepted for a
 * club the caller runs. Core and RLS decide what they may do. Results are codes under `Actions`.
 */

const VN_OFFSET = '+07:00'
const DAY_MS = 86_400_000

const int = (form: FormData, key: string, fallback: number) => {
  const n = Number(str(form, key))
  return str(form, key) !== '' && Number.isInteger(n) ? n : fallback
}

/** A Vietnam wall-clock date and time as an instant. */
function instant(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null
  const d = new Date(`${date}T${time}:00${VN_OFFSET}`)
  return Number.isNaN(d.getTime()) ? null : d
}

const refresh = (gameId?: string) => {
  revalidatePath('/games', 'layout')
  // Home's seven days list the viewer's own games.
  revalidatePath('/home')
  if (gameId) revalidatePath(`/games/${gameId}`)
}

/**
 * Opens a game from the create form. A priced game needs the organiser's receiving account:
 * when they have none yet, the form sends it along and it is saved first.
 */
export async function createGameAction(
  form: FormData,
): Promise<ActionResult & { gameId?: string }> {
  const session = await requireSession()
  const db = await getDb()
  const start = instant(str(form, 'date'), str(form, 'startTime'))
  let end = instant(str(form, 'date'), str(form, 'endTime'))
  if (!start || !end) return fail('gamesTimeInvalid')
  // A game past midnight ends the next day.
  if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + DAY_MS)
  const format = str(form, 'format') === 'fill_in' ? 'fill_in' : 'open_session'
  const positions = GAME_POSITIONS.map((p) => ({
    position: p,
    count: int(form, `pos_${p}`, 0),
  })).filter((p) => p.count > 0)
  const usePositions = format === 'fill_in' && str(form, 'byPosition') === 'on'
  const capacity = usePositions
    ? positions.reduce((n, p) => n + p.count, 0)
    : int(form, 'capacity', 0)
  const price = int(form, 'pricePerPerson', 0)
  const gender = str(form, 'genderMix')
  const forClub = str(form, 'forClub') === 'on' && session.ctx?.role === 'admin'
  // The directory's own place, not one from the form: the map and the ward follow from it.
  const venue = await loadVenueBySlug(str(form, 'venueSlug'))
  const input: GameInput = {
    clubId: forClub ? session.ctx!.clubId : null,
    sport: str(form, 'sport'),
    format,
    venueName: str(form, 'venueName'),
    venueAddress: str(form, 'venueAddress') || venue?.address || null,
    ...(venue && { venueId: venue.id, venueLocation: venue.location }),
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    levelMin: int(form, 'levelMin', 1),
    levelMax: int(form, 'levelMax', 5),
    genderMix: gender === 'men' || gender === 'women' || gender === 'mixed' ? gender : null,
    capacity,
    positions: usePositions ? positions : null,
    pricePerPerson: price,
    joinMode: str(form, 'joinMode') === 'request' ? 'request' : 'instant',
    leaveCutoffHours: int(form, 'leaveCutoffHours', 24),
    visibility: str(form, 'visibility') === 'unlisted' ? 'unlisted' : 'public',
    organiserPlays: str(form, 'organiserPlays') === 'on',
    note: str(form, 'note') || null,
  }
  if (price > 0 && str(form, 'accountNumber')) {
    try {
      await setOrganiserPaymentAccount(
        db,
        { userId: session.userId },
        {
          bankBin: str(form, 'bankBin'),
          accountNumber: str(form, 'accountNumber'),
          accountName: str(form, 'accountName').toUpperCase(),
        },
      )
    } catch (err) {
      if (err instanceof DomainError) return fail('gamesAccountInvalid')
      throw err
    }
  } else if (price > 0) {
    const has = await getOrganiserPaymentAccount(db, { userId: session.userId }).then(
      () => true,
      () => false,
    )
    if (!has) return fail('gamesPaymentAccountRequired')
  }
  const r = await personAction((d, user) => createGame(d, forClub ? session.ctx! : user, input), {
    success: 'gamesCreated',
    problems: { payment_account_required: 'gamesPaymentAccountRequired' },
  })
  if (r.success) refresh()
  return { success: r.success, code: r.code, values: r.values, gameId: r.result?.id }
}

export async function joinGameAction(
  gameId: string,
  opts: { position?: string; shareToken?: string } = {},
): Promise<ActionResult> {
  const position = (GAME_POSITIONS as readonly string[]).includes(opts.position ?? '')
    ? (opts.position as GamePosition)
    : null
  const r = await personAction(
    (db, user) => joinGame(db, user, gameId, { position, shareToken: opts.shareToken ?? null }),
    { success: 'gamesJoined' },
  )
  if (!r.success) return r
  refresh(gameId)
  const state = r.result?.myPlace?.state
  return {
    success: true,
    code:
      state === 'waitlisted'
        ? 'gamesJoinedWaitlist'
        : state === 'requested'
          ? 'gamesRequested'
          : 'gamesJoined',
    values:
      state === 'waitlisted' ? { position: r.result?.myPlace?.waitlistPosition ?? 1 } : undefined,
  }
}

export async function leaveGameAction(gameId: string): Promise<ActionResult> {
  const r = await personAction((db, user) => leaveGame(db, user, gameId), { success: 'gamesLeft' })
  if (r.success) refresh(gameId)
  return { success: r.success, code: r.code }
}

export async function confirmPlaceAction(gameId: string): Promise<ActionResult> {
  const r = await personAction((db, user) => confirmGamePlace(db, user, gameId), {
    success: 'gamesConfirmed',
  })
  if (r.success) refresh(gameId)
  return { success: r.success, code: r.code }
}

type PlaceAction = 'accept' | 'remove' | 'paid' | 'unpaid' | 'noShow'

/** The organiser acts on one place. */
export async function placeAction(
  gameId: string,
  placeId: string,
  action: PlaceAction,
): Promise<ActionResult> {
  const r = await personAction(
    (db, user) => {
      switch (action) {
        case 'accept':
          return acceptGamePlace(db, user, gameId, placeId)
        case 'remove':
          return removeGamePlace(db, user, gameId, placeId)
        case 'paid':
          return setGamePlacePaid(db, user, gameId, placeId, true)
        case 'unpaid':
          return setGamePlacePaid(db, user, gameId, placeId, false)
        case 'noShow':
          return markGameNoShow(db, user, gameId, placeId)
      }
    },
    {
      success: (
        {
          accept: 'gamesAccepted',
          remove: 'gamesRemoved',
          paid: 'gamesMarkedPaid',
          unpaid: 'gamesMarkedUnpaid',
          noShow: 'gamesMarkedNoShow',
        } as const
      )[action],
    },
  )
  if (r.success) refresh(gameId)
  return { success: r.success, code: r.code }
}

type GameAction = 'lock' | 'unlock' | 'cancel' | 'requestMode' | 'instantMode'

/** The organiser acts on the whole game. */
export async function gameAction(gameId: string, action: GameAction): Promise<ActionResult> {
  const r = await personAction(
    (db, user) => {
      switch (action) {
        case 'lock':
          return lockGameLineup(db, user, gameId)
        case 'unlock':
          return unlockGameLineup(db, user, gameId)
        case 'cancel':
          return cancelGame(db, user, gameId)
        case 'requestMode':
          return updateGame(db, user, gameId, { joinMode: 'request' })
        case 'instantMode':
          return updateGame(db, user, gameId, { joinMode: 'instant' })
      }
    },
    {
      success: (
        {
          lock: 'gamesLocked',
          unlock: 'gamesUnlocked',
          cancel: 'gamesCancelled',
          requestMode: 'gamesJoinModeChanged',
          instantMode: 'gamesJoinModeChanged',
        } as const
      )[action],
    },
  )
  if (r.success) refresh(gameId)
  return { success: r.success, code: r.code }
}

/** Takes another club's match post for a club where the caller is an admin (its captain). */
export async function acceptMatchAction(clubId: string, shareToken: string): Promise<ActionResult> {
  const session = await requireSession()
  const club = session.memberships.find(
    (m) => m.clubId === clubId && m.status === 'active' && m.role === 'admin',
  )
  if (!club) return fail('forbidden')
  const r = await personAction(
    async (db, user) => {
      // The same rule as the API's: a deposit needs a verified phone unless the config says not.
      const phone = await (await opsConfig()).get('phone_verification')
      return acceptMatchPost(
        db,
        { clubId: club.clubId, userId: user.userId, role: club.role },
        shareToken,
        new Date(),
        { requireVerifiedPhoneForDeposits: phone?.requireVerifiedPhoneForDeposits ?? true },
      )
    },
    { success: 'matchAccepted' },
  )
  if (r.success) refresh()
  return { success: r.success, code: r.code }
}
