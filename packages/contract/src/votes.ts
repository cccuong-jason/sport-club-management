import { z } from 'zod'

export const VoteInput = z
  .object({
    first: z.string().min(1),
    firstReasons: z.array(z.string()),
    firstOtherReason: z.string().optional(),

    second: z.string().min(1),
    secondReasons: z.array(z.string()),
    secondOtherReason: z.string().optional(),

    third: z.string().min(1),
    thirdReasons: z.array(z.string()),
    thirdOtherReason: z.string().optional(),
  })
  .refine((v) => v.first !== v.second && v.first !== v.third && v.second !== v.third, {
    message:
      'Selections must be unique. You cannot select the same player for multiple ranks.',
  })
export type VoteInput = z.infer<typeof VoteInput>
