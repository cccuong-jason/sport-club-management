'use server'

import { revalidatePath } from 'next/cache'
import type { SkillId, StrengthSource } from '@scm/contract'
import { pickGameStrengths, pickMatchStrengths } from '@scm/core'
import type { z } from 'zod'
import { clubAction, personAction, type ActionResult } from '@/lib/server/action'
import { playerCardRules } from '@/lib/server/player'

/** Up to two strengths of one person; core holds the window, the number of people and who played. */
export async function pickStrengths(
  source: StrengthSource,
  id: string,
  clubId: string | null,
  personId: string,
  skills: z.infer<typeof SkillId>[],
): Promise<ActionResult> {
  const rules = await playerCardRules()
  const now = new Date()
  const r =
    source === 'match' && clubId
      ? await clubAction(
          (db, ctx) => pickMatchStrengths(db, ctx, id, personId, { skills }, now, rules),
          { success: 'strengthsSaved', conflict: 'strengthsClosed' },
          clubId,
        )
      : await personAction(
          (db, user) => pickGameStrengths(db, user, id, personId, { skills }, now, rules),
          {
            success: 'strengthsSaved',
            problems: {
              rating_window_closed: 'strengthsClosed',
              rating_cap_reached: 'strengthsClosed',
            },
          },
        )
  revalidatePath('/home')
  return { success: r.success, code: r.code }
}
