'use server'

import { revalidatePath } from 'next/cache'
import { createSeason as createSeasonRepo } from '@scm/core'
import { clubAction, str } from '@/lib/server/action'

export async function createSeason(formData: FormData) {
  const r = await clubAction(
    (db, ctx) =>
      createSeasonRepo(db, ctx, {
        name: str(formData, 'name'),
        startDate: str(formData, 'startDate'),
        endDate: str(formData, 'endDate'),
      }),
    {
      success: 'Đã tạo mùa giải',
      validation_failed: 'Cần tên mùa giải và ngày kết thúc không trước ngày bắt đầu',
    },
  )
  revalidatePath('/seasons')
  return r
}
