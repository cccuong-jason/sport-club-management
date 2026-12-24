'use server'

import { revalidatePath } from 'next/cache'
import {
  ratePlayer,
  setMemberMatchAttendance,
  setMyMatchAttendance,
  setOrganiserNote,
} from '@scm/core'
import {
  MatchAttendanceInput,
  OrganiserNoteInput,
  PLAYER_ATTRIBUTES,
  PlayerRatingInput,
  type MatchAttendanceState,
} from '@scm/contract'
import { clubAction, fail, str } from '@/lib/server/action'
import { playerCardRules } from '@/lib/server/player'

/*
 * Attendance and the organiser's note on a club match (ADR 0056). `clubId` is the player's club
 * in that match, which need not be the active one: Home shows the matches of every club.
 */

/** The matches of a player show on several screens, so every page's data is refreshed. */
const refresh = () => revalidatePath('/', 'layout')

export async function answerMatchAttendance(
  clubId: string,
  matchId: string,
  state: MatchAttendanceState,
) {
  const input = MatchAttendanceInput.safeParse({ state })
  if (!input.success) return fail('validationFailed')
  const r = await clubAction(
    (db, ctx) => setMyMatchAttendance(db, ctx, matchId, input.data),
    { success: 'matchAttendanceSaved', conflict: 'matchAttendanceClosed' },
    clubId,
  )
  refresh()
  return r
}

export async function answerMatchAttendanceFor(
  clubId: string,
  matchId: string,
  userId: string,
  state: MatchAttendanceState,
) {
  const input = MatchAttendanceInput.safeParse({ state })
  if (!input.success) return fail('validationFailed')
  const r = await clubAction(
    (db, ctx) => setMemberMatchAttendance(db, ctx, matchId, userId, input.data),
    { success: 'matchAttendanceMemberSaved', conflict: 'matchAttendanceClosed' },
    clubId,
  )
  refresh()
  return r
}

export async function saveOrganiserNote(clubId: string, matchId: string, text: string | null) {
  const input = OrganiserNoteInput.safeParse({ text })
  if (!input.success) return fail('validationFailed')
  const r = await clubAction(
    (db, ctx) => setOrganiserNote(db, ctx, matchId, input.data),
    { success: 'matchNoteSaved', conflict: 'matchNoteClosed' },
    clubId,
  )
  refresh()
  return r
}

/** A player's scores for a teammate of a finished match (ADR 0039); core holds the window and caps. */
export async function rateTeammateAction(
  clubId: string,
  matchId: string,
  entryId: string,
  form: FormData,
) {
  const scores = PLAYER_ATTRIBUTES.flatMap((a) => (str(form, a) ? [[a, Number(str(form, a))]] : []))
  const input = PlayerRatingInput.safeParse(Object.fromEntries(scores))
  if (!input.success) return fail('validationFailed')
  const rules = await playerCardRules()
  const r = await clubAction(
    (db, ctx) => ratePlayer(db, ctx, matchId, entryId, input.data, new Date(), rules),
    { success: 'playerRated', conflict: 'playerRatingClosed' },
    clubId,
  )
  revalidatePath('/home')
  revalidatePath(`/games/rate/${matchId}`)
  return r
}
