'use server'

import { revalidatePath } from 'next/cache'
import {
  DomainError,
  createEvent as createEventRepo,
  notifyInTx,
  parseVnd,
  setRsvp,
  withClub,
} from '@scm/core'
import { clubAction, str } from '@/lib/server/action'
import { formatDate } from '@/lib/format'

export async function createEvent(formData: FormData) {
  const fee = str(formData, 'matchFee')
  const result = await clubAction(
    async (db, ctx) => {
      const matchFee = fee ? parseVnd(fee) : null
      if (fee && matchFee === null) throw new DomainError('validation_failed', 'Invalid match fee')
      const event = await createEventRepo(db, ctx, {
        title: str(formData, 'title'),
        type: str(formData, 'type') === 'match' ? 'match' : 'training',
        date: str(formData, 'date'),
        startTime: str(formData, 'startTime'),
        endTime: str(formData, 'endTime'),
        location: str(formData, 'location'),
        seasonId: str(formData, 'seasonId') || null,
        matchFee,
      })
      await withClub(db, ctx, (tx) =>
        notifyInTx(tx, ctx.clubId, {
          to: 'members',
          exclude: [ctx.userId],
          message: `${event.type === 'match' ? 'Trận đấu' : 'Buổi tập'} mới: ${event.title}, ${formatDate(event.startsAt, { weekday: true })}`,
          link: `/events/${event.id}`,
        }),
      )
    },
    {
      success: 'Đã tạo sự kiện',
      validation_failed: 'Thông tin sự kiện chưa hợp lệ (tiêu đề, ngày, giờ HH:mm, địa điểm).',
      not_found: 'Mùa giải không tồn tại',
    },
  )
  revalidatePath('/events')
  return result
}

export async function rsvpAction(eventId: string, status: 'yes' | 'no' | 'maybe') {
  const result = await clubAction((db, ctx) => setRsvp(db, ctx, eventId, status), {
    success: 'Đã ghi nhận phản hồi',
    conflict: 'Sự kiện đã đóng đăng ký',
  })
  revalidatePath(`/events/${eventId}`)
  return result
}
