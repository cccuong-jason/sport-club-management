import { z } from 'zod'
import { IsoDate } from './common'

export const SeasonInput = z
  .object({
    name: z.string().trim().min(1, 'Season name is required').max(80),
    startDate: IsoDate,
    endDate: IsoDate,
  })
  .refine((s) => s.endDate >= s.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  })
export type SeasonInput = z.infer<typeof SeasonInput>
