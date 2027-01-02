import { getLocale, getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { CityDrawing } from '@/components/landing/CityDrawing'
import { Welcome } from '@/components/welcome/Welcome'
import { AREAS, DRAWN } from '@/lib/cities'
import { CITY_SHAPES } from '@/lib/city-shapes'
import {
  choicesQuery,
  CITY_IDS,
  FINDER_SPORTS,
  gamesQuery,
  hasChoices,
  LEVELS,
  parseChoices,
} from '@/lib/finder'
import { finderDays } from '@/lib/finder-days'
import { dateStrip } from '@/lib/games-map'
import { areaViews } from '@/lib/server/areas'
import { areaViewOf } from '@/lib/server/finder-areas'
import { STRIP_DAYS } from '@/lib/server/games-map'
import { isNewcomer, loadPreferences, suitLevelOf } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { firstStep, givenBy, isStep, tidyName } from '@/lib/welcome'

export async function generateMetadata() {
  const t = await getTranslations('Welcome')
  return { title: t('title') }
}

/**
 * The first questions of a new player (ADR 0064): four small ones, each can be skipped, and one figure
 * that becomes them. Whoever is not new goes on to where they were heading, unless they opened a
 * question themselves (`step`, from Home's "change" link or a reload).
 */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await requireSession()
  const [query, locale] = await Promise.all([searchParams, getLocale()])
  const now = new Date()
  const choices = parseChoices(query, finderDays(now), AREAS)
  const onward =
    query.to === 'games' || hasChoices(choices, null)
      ? `/${locale}/games${gamesQuery(choices, dateStrip(now, STRIP_DAYS))}`
      : `/${locale}/home`
  if (!isStep(query.step) && !(await isNewcomer(session))) redirect(onward)

  const [saved, named, onMap, tSports, t] = await Promise.all([
    loadPreferences(session),
    areaViews(),
    areaViewOf(choices.area),
    getTranslations('Sports'),
    getTranslations('Landing'),
  ])
  const given = givenBy(choices)
  const area = onMap ?? named.find((a) => a.id === choices.area) ?? null
  return (
    <Welcome
      from={choicesQuery(choices)}
      first={isStep(query.step) ? query.step : firstStep(given)}
      given={given}
      later={onward}
      answers={{
        sports: choices.sport ? [choices.sport] : (saved?.sports ?? []),
        level: choices.level ?? suitLevelOf(saved),
        name: tidyName(session.name),
        figure: saved?.figure ?? null,
      }}
      area={area}
      city={choices.city}
      sports={FINDER_SPORTS.map((id) => ({ id, label: tSports(id) }))}
      levels={LEVELS.map(({ id }) => ({
        id,
        label: t(`levels.${id}`),
      }))}
      areas={named}
      cities={CITY_IDS.map((id) => ({ id, label: t(`cities.${id}`) }))}
      drawings={DRAWN.map((id) => ({
        id,
        box: CITY_SHAPES[id].box,
        width: CITY_SHAPES[id].width,
        height: CITY_SHAPES[id].height,
        drawing: <CityDrawing city={id} chosen={null} />,
      }))}
    />
  )
}
