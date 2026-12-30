import 'server-only'
import type { Member } from '@scm/core'
import type { Messages } from 'next-intl'
import { getTranslations } from 'next-intl/server'

type Position = keyof Messages['PlayerCard']['positions']

/** What a member plays in their club's sport as they gave it themselves (ADR 0070), or null. */
export async function ownPositionLabel() {
  const t = await getTranslations('PlayerCard.positions')
  return (m: Pick<Member, 'sportPositions'>): string | null =>
    m.sportPositions?.positions.map((id) => t(id as Position)).join(', ') || null
}
