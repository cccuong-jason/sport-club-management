'use server'

import { revalidatePath } from 'next/cache'
import { DomainError, createEvent as createEventRepo, parseVnd, setRsvp, withClub } from '@scm/core'
import { clubAction, str } from '@/lib/server/action'
import { notifyInTx } from '@/lib/server/notify'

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
          messageKey: 'eventsCreated',
          params: { type: event.type, title: event.title },
          link: `/events/${event.id}`,
        }),
      )
    },
    {
      success: 'eventsCreated',
      validation_failed: 'eventsInvalid',
      not_found: 'eventsSeasonNotFound',
    },
  )
  revalidatePath('/events')
  return result
}

export async function rsvpAction(eventId: string, status: 'yes' | 'no' | 'maybe') {
  const result = await clubAction((db, ctx) => setRsvp(db, ctx, eventId, status), {
    success: 'eventsRsvpSaved',
    conflict: 'eventsRsvpClosed',
  })
  revalidatePath(`/events/${eventId}`)
  return result
}
