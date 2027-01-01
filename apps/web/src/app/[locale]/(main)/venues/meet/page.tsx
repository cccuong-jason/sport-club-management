import { venueSport } from '@scm/contract'
import { unitsAt, areasByCode } from '@scm/core'
import { getTranslations } from 'next-intl/server'
import { SportBall } from '@/components/sport-art/SportArt'
import { MeetingPlanner } from '@/components/wards/MeetingPlanner'
import { getDb } from '@/lib/server/db'
import { initialMapView, loadSportIds } from '@/lib/server/games-map'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Meeting')
  return { title: t('title') }
}

const FIRST = 'ho-chi-minh-city'

/**
 * A fair meeting point for two to four people (ADR 0077). Nothing about them is in the address or kept:
 * the page forgets them when it is closed. It opens on the player's city, never on their position.
 */
export default async function MeetPage() {
  const session = await requireSession()
  const db = await getDb()
  const [t, ids, saved, view] = await Promise.all([
    getTranslations('Sports'),
    loadSportIds(),
    loadPreferences(session),
    initialMapView(session),
  ])
  const sports = ids.flatMap((id) => {
    const s = venueSport.safeParse(id)
    return s.success
      ? [{ id: s.data, label: t(s.data), ball: <SportBall sport={s.data} size={56} /> }]
      : []
  })
  const [unit] = view.origin === 'club' ? await unitsAt(db, [view.centre]) : []
  const province = unit && (await areasByCode(db, [unit])).get(unit)?.provinceId
  return (
    <MeetingPlanner
      sports={sports}
      sport={sports.find((s) => s.id === saved?.sports[0])?.id ?? sports[0]!.id}
      province={province ?? FIRST}
    />
  )
}
