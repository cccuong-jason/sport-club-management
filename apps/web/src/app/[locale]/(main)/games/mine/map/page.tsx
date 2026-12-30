import { getPlayedWards } from '@scm/core'
import { getTranslations } from 'next-intl/server'
import { MyMap } from '@/components/wards/MyMap'
import { getDb } from '@/lib/server/db'
import { areaNames, unitKinds } from '@/lib/server/map-area'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('MyMap')
  return { title: t('title'), robots: { index: false } }
}

/** Where an empty map opens. */
const FIRST = 'ho-chi-minh-city'

/**
 * The wards the player really played in (ADR 0077), for them alone: read for the session, with no
 * parameter that could name somebody else, and never cached.
 */
export default async function MyMapPage() {
  const session = await requireSession()
  const [played, names] = await Promise.all([
    getPlayedWards(await getDb(), { userId: session.userId }),
    areaNames(),
  ])
  const wards = played.wards.map(({ code, provinceId, games, frame, mark, ...a }) => ({
    code,
    provinceId,
    games,
    frame,
    mark,
    label: names.label({ code, ...a }),
    province: names.province(provinceId),
  }))
  // The province with the most games, not the one of the busiest ward.
  const sum = new Map<string, number>()
  for (const w of wards) sum.set(w.provinceId, (sum.get(w.provinceId) ?? 0) + w.games)
  const home = [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? FIRST
  return (
    <MyMap
      wards={wards}
      games={played.games}
      withoutWard={played.withoutWard}
      home={home}
      kind={await unitKinds(wards.map((w) => w.code))}
    />
  )
}
