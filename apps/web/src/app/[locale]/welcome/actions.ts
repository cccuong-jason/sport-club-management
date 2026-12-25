'use server'

import { PlayerFigure } from '@scm/contract'
import { savePlayerPreferences, updateOwnProfile } from '@scm/core'
import { getLocale } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { FINDER_SPORTS, parseLevel, type FinderSport } from '@/lib/finder'
import { returnPath } from '@/lib/return-path'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { NAME_MIN, tidyName } from '@/lib/welcome'

const sportsOf = (raw: unknown) =>
  Array.isArray(raw)
    ? raw.filter((s): s is FinderSport => (FINDER_SPORTS as readonly unknown[]).includes(s))
    : []

/** "Later": keeps what was said so far and leaves at once, saved or not. Works before hydration. */
export async function putOffWelcome(form: FormData) {
  const { userId } = await requireSession()
  const locale = await getLocale()
  try {
    await savePlayerPreferences(
      await getDb(),
      { userId },
      {
        sports: sportsOf(String(form.get('sports') ?? '').split(',')),
        suitLevel: parseLevel(String(form.get('level') ?? '')),
        onboarding: 'skipped',
      },
    )
  } catch (err) {
    console.error('[welcome later]', err)
  }
  // Only a path of this app; the host does not matter.
  redirect(returnPath(String(form.get('to') ?? ''), 'http://localhost') ?? `/${locale}/home`)
}

/**
 * The last question answered: saves what the player said suits them (ADR 0064). Neither a position nor an area is taken: both
 * stay on the device. No page is refreshed here; the caller moves on by itself.
 */
export async function saveWelcome(answers: {
  sports: string[]
  level: number | null
  /** Only when they gave one. */
  name?: string
  /** The figure they picked; null is the neutral one. */
  figure?: number | null
}): Promise<{ ok: boolean }> {
  const session = await requireSession()
  const user = { userId: session.userId }
  try {
    const db = await getDb()
    const figure = PlayerFigure.nullable().safeParse(answers.figure)
    const name = tidyName(String(answers.name ?? ''))
    if ([...name].length >= NAME_MIN && name !== session.name)
      await updateOwnProfile(db, user, { name })
    await savePlayerPreferences(db, user, {
      sports: sportsOf(answers.sports),
      suitLevel: parseLevel(String(answers.level ?? '')),
      onboarding: 'finished',
      ...(figure.success && { figure: figure.data }),
    })
    return { ok: true }
  } catch (err) {
    console.error('[welcome]', err)
    return { ok: false }
  }
}

/** The one sport picked on Home, by somebody who never saw the questions. */
export async function saveSport(sport: string): Promise<{ ok: boolean }> {
  const session = await requireSession()
  const sports = sportsOf([sport])
  if (!sports.length) return { ok: false }
  try {
    await savePlayerPreferences(await getDb(), { userId: session.userId }, { sports })
    return { ok: true }
  } catch (err) {
    console.error('[welcome sport]', err)
    return { ok: false }
  }
}
