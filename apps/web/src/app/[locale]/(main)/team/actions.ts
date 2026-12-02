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
        success: 'Đã thêm thành viên vào CLB',
        conflict: 'Người này đã là thành viên của CLB',
        validation_failed: 'Cần họ tên và email hợp lệ',
      },
    ),
  )
}

export async function setRole(formData: FormData) {
  const role = str(formData, 'role') === 'admin' ? 'admin' : 'member'
  return done(
    await clubAction((db, ctx) => setMemberRole(db, ctx, str(formData, 'userId'), role), {
      success: 'Đã cập nhật vai trò',
      conflict: 'CLB cần ít nhất một quản trị viên',
    }),
  )
}

export async function setStatus(formData: FormData) {
  const status = str(formData, 'status') === 'inactive' ? 'inactive' : 'active'
  return done(
    await clubAction((db, ctx) => setMemberStatus(db, ctx, str(formData, 'userId'), status), {
      success: status === 'active' ? 'Đã duyệt / kích hoạt thành viên' : 'Đã tạm ngưng thành viên',
      conflict: 'CLB cần ít nhất một quản trị viên đang hoạt động',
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
      { success: 'Đã cập nhật thông tin' },
    ),
  )
}

export async function removeMember(userId: string) {
  return done(
    await clubAction((db, ctx) => removeMemberRepo(db, ctx, userId), {
      success: 'Đã xoá thành viên khỏi CLB',
      conflict: 'Không thể xoá quản trị viên cuối cùng',
    }),
  )
}

export async function requestLeaveClub() {
  return done(
    await clubAction((db, ctx) => requestLeave(db, ctx), {
      success: 'Đã gửi yêu cầu rời CLB. Sẽ tự động rời sau 7 ngày nếu chưa được duyệt.',
      conflict: 'Quản trị viên cuối cùng không thể rời CLB',
    }),
  )
}

export async function approveTransfer(userId: string) {
  return done(
    await clubAction((db, ctx) => approveLeave(db, ctx, userId), {
      success: 'Đã duyệt yêu cầu rời CLB',
    }),
  )
}
