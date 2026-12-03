'use server'

import { revalidatePath } from 'next/cache'
import { markAllAttendance, markAttendance, type AttendanceStatus } from '@scm/core'
import { clubAction } from '@/lib/server/action'

const STATUSES: AttendanceStatus[] = ['present', 'absent', 'unexpected']
const asStatus = (s: string): AttendanceStatus =>
  STATUSES.includes(s as AttendanceStatus) ? (s as AttendanceStatus) : 'present'

/** Marks every active member of the active club. Nobody outside it. */
export async function markAll(eventId: string, status: string) {
  const r = await clubAction((db, ctx) => markAllAttendance(db, ctx, eventId, asStatus(status)), {
    success: 'attendanceAllMarked',
  })
  revalidatePath(`/attendance/${eventId}`)
  return r
}

export async function setOne(eventId: string, userId: string, status: string) {
  const r = await clubAction(
    (db, ctx) => markAttendance(db, ctx, eventId, userId, asStatus(status)),
    { success: 'attendanceUpdated' },
  )
  revalidatePath(`/attendance/${eventId}`)
  return r
}
