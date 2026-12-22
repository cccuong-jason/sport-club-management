'use server'

import { revalidatePath } from 'next/cache'
import { setMemberMatchAttendance, setMyMatchAttendance, setOrganiserNote } from '@scm/core'
import { MatchAttendanceInput, OrganiserNoteInput, type MatchAttendanceState } from '@scm/contract'
import { clubAction, fail } from '@/lib/server/action'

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
