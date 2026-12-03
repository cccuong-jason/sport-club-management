'use server'

import { revalidatePath } from 'next/cache'
import {
  addMemberByEmail,
  approveLeave,
  removeMember as removeMemberRepo,
  requestLeave,
  setMemberRole,
  setMemberStatus,
  updateMemberProfile,
} from '@scm/core'
import { clubAction, str } from '@/lib/server/action'

const done = <T>(r: T) => {
  revalidatePath('/team')
  return r
}

export async function addMember(formData: FormData) {
  return done(
    await clubAction(
      (db, ctx) =>
        addMemberByEmail(db, ctx, {
          name: str(formData, 'name'),
          email: str(formData, 'email'),
          position: str(formData, 'position') || null,
        }),
      {
        success: 'teamMemberAdded',
        conflict: 'teamAlreadyMember',
        validation_failed: 'teamNameEmailRequired',
      },
    ),
  )
}

export async function setRole(formData: FormData) {
  const role = str(formData, 'role') === 'admin' ? 'admin' : 'member'
  return done(
    await clubAction((db, ctx) => setMemberRole(db, ctx, str(formData, 'userId'), role), {
      success: 'teamRoleUpdated',
      conflict: 'teamNeedsAdmin',
    }),
  )
}

export async function setStatus(formData: FormData) {
  const status = str(formData, 'status') === 'inactive' ? 'inactive' : 'active'
  return done(
    await clubAction((db, ctx) => setMemberStatus(db, ctx, str(formData, 'userId'), status), {
      success: status === 'active' ? 'teamMemberActivated' : 'teamMemberSuspended',
      conflict: 'teamNeedsActiveAdmin',
    }),
  )
}

/** Name and position only, for a member of the active club. Email belongs to the sign-in provider. */
export async function updateMemberDetails(formData: FormData) {
  return done(
    await clubAction(
      (db, ctx) =>
        updateMemberProfile(db, ctx, str(formData, 'userId'), {
          name: str(formData, 'name') || undefined,
          position: str(formData, 'position') || null,
        }),
      { success: 'teamDetailsUpdated' },
    ),
  )
}

export async function removeMember(userId: string) {
  return done(
    await clubAction((db, ctx) => removeMemberRepo(db, ctx, userId), {
      success: 'teamMemberRemoved',
      conflict: 'teamLastAdminRemove',
    }),
  )
}

export async function requestLeaveClub() {
  return done(
    await clubAction((db, ctx) => requestLeave(db, ctx), {
      success: 'teamLeaveRequested',
      conflict: 'teamLastAdminLeave',
    }),
  )
}

export async function approveTransfer(userId: string) {
  return done(
    await clubAction((db, ctx) => approveLeave(db, ctx, userId), {
      success: 'teamLeaveApproved',
    }),
  )
}
