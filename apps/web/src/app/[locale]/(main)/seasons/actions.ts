'use server'

import { revalidatePath } from 'next/cache'
import { connectDB } from '@/lib/db'
import { getAuthUser } from '@/lib/auth-user'
import { isAdmin } from '@scm/core'
import { Season } from '@/models/Season'
import { buildSeasonCreateInput } from '@scm/core'

export async function createSeason(formData: FormData) {
  const authUser = await getAuthUser()
  if (!authUser?.activeClubId || !isAdmin(authUser.role)) return

  await connectDB()

  const payload = buildSeasonCreateInput(
    {
      name: String(formData.get('name') || ''),
      startDate: String(formData.get('startDate') || ''),
      endDate: String(formData.get('endDate') || ''),
    },
    { clubId: authUser.activeClubId, userId: authUser.mongoId },
  )

  await Season.create(payload)
  revalidatePath('/seasons')
}
