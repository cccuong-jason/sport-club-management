import { SeasonInput } from '@scm/contract'
import { DomainError, type ClubContext } from './context'

export type SeasonFormInput = { name: string; startDate: string; endDate: string }

export function validateSeasonFormInput(input: SeasonFormInput) {
  const parsed = SeasonInput.safeParse(input)
  if (!parsed.success) {
    throw new DomainError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid season')
  }
  return {
    name: parsed.data.name,
    startDate: new Date(parsed.data.startDate),
    endDate: new Date(parsed.data.endDate),
  }
}

export function buildSeasonCreateInput(input: SeasonFormInput, ctx: ClubContext) {
  return { ...validateSeasonFormInput(input), clubId: ctx.clubId, createdBy: ctx.userId }
}
