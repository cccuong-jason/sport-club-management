import { EventInput } from '@scm/contract'
import { DomainError, type ClubContext } from './context'

export type EventFormInput = {
  title: string
  type: string
  date: string
  startTime: string
  endTime: string
  location: string
  seasonId?: string | null
}

export function validateEventFormInput(input: EventFormInput) {
  const parsed = EventInput.safeParse({ ...input, seasonId: input.seasonId || undefined })
  if (!parsed.success) throw new DomainError('validation_failed', 'Invalid event data')
  const date = new Date(parsed.data.date)
  return { ...parsed.data, date, seasonId: parsed.data.seasonId ?? null }
}

export function buildEventCreateInput(input: EventFormInput, ctx: ClubContext) {
  const parsed = validateEventFormInput(input)
  return { ...parsed, clubId: ctx.clubId, createdBy: ctx.userId }
}
