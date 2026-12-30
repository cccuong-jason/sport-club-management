'use server'

import { getLocale } from 'next-intl/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isCardSport } from '@scm/contract'
import { setPlayerSport } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { requireSession } from '@/lib/server/session'

async function setSport(sport: string, listed: boolean) {
  const session = await requireSession()
  if (!isCardSport(sport)) return false
  const db = await getDb()
  const { userId } = session
  if (listed) {
    // The only sport on the card may be there for want of another (football): one more keeps it.
    const { sports } = await loadPlayerSports(session)
    if (sports.length === 1) await setPlayerSport(db, { userId }, sports[0]!.sport, true)
  }
  await setPlayerSport(db, { userId }, sport, listed)
  revalidatePath('/', 'layout')
  return true
}

/** Puts a sport on the caller's card and opens it there. A plain form: it needs no client code. */
export async function addSport(sport: string): Promise<void> {
  const known = await setSport(sport, true)
  redirect(`/${await getLocale()}/profile${known ? `?sport=${sport}` : ''}`)
}

/** Takes a sport off again; matches and a position of it stay where they are. */
export async function removeSport(sport: string): Promise<void> {
  await setSport(sport, false)
  redirect(`/${await getLocale()}/profile`)
}
