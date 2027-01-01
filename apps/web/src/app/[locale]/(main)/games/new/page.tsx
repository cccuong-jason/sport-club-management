import { GAME_LIMITS } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { CreateGameForm } from '@/components/games/CreateGameForm'
import { isLive } from '@/lib/agenda'
import { AREAS } from '@/lib/cities'
import { bandsOf, parseLevel } from '@/lib/finder'
import { loadPaymentAccount } from '@/lib/server/games'
import { loadAgendaBetween, loadSports } from '@/lib/server/player'
import { loadMapArea, type MapArea } from '@/lib/server/map-area'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { loadListedVenue } from '@/lib/server/listed-venue'
import { dayStart, shiftDay, vnDayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('GameForm')
  return { title: t('pageTitle') }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The day Home's week asked for (`?date=`) while a game can be opened for it, else tomorrow. */
function defaultDay(asked: string | undefined, today: string, last: string): string {
  // Strings compare as dates: both are yyyy-mm-dd.
  return asked && DAY.test(asked) && asked >= today && asked <= last ? asked : shiftDay(today, 1)
}

/** "Go Vap, Ho Chi Minh City" in Vietnamese, as addresses are. */
async function addressOf({ kind, name, provinceId }: MapArea) {
  const t = await getTranslations({ locale: 'vi', namespace: 'SeoPages.provinces' })
  return kind === 'province' ? t(provinceId) : `${name}, ${t(provinceId)}`
}

/**
 * Open a game individual players join (ADR 0053), in five steps (ADR 0079). Options come from the server
 * (sports table, contract limits), so the zod contract stays off the client.
 */
export default async function NewGamePage({
  searchParams,
}: {
  /** The day from Home's week; all of them from the landing (ADR 0063). */
  searchParams: Promise<{
    date?: string
    sport?: string
    area?: string
    level?: string
    /** A directory venue, from the meeting point (ADR 0077). */
    venue?: string
  }>
}) {
  const { date, sport, area: areaId, level: levelId, venue: venueId } = await searchParams
  const session = await requireSession()
  const now = new Date()
  const today = vnDayKey(now)
  const lastDay = shiftDay(today, GAME_LIMITS.maxDaysAhead - 1)
  const [tSports, tBrand, sports, account, saved, venue, agenda] = await Promise.all([
    getTranslations('Sports'),
    getTranslations('Brand'),
    loadSports(),
    loadPaymentAccount(session),
    loadPreferences(session),
    loadListedVenue(venueId),
    // Whole days: a game of this morning still marks its day.
    loadAgendaBetween(session, dayStart(today), dayStart(shiftDay(lastDay, 1))),
  ])
  type SportKey = Parameters<typeof tSports>[0]
  const playable = sports.filter((s) =>
    s.formats.some((f) => f === 'open_session' || f === 'fill_in'),
  )
  const club =
    session.ctx?.role === 'admin' && session.activeClub
      ? { name: session.activeClub.clubName }
      : null
  // Addresses are written in Vietnamese in either language, and core reads the district from them.
  const area = AREAS.find((a) => a.id === areaId)
  // Or the ward or province the map showed (ADR 0067), by its code.
  const onMap = area ? null : await loadMapArea(areaId)
  const tPlace = await getTranslations({ locale: 'vi', namespace: 'Landing' })
  const areaName = area && tPlace(`areas.${area.id}` as 'areas.quan-1')
  const asked = parseLevel(levelId)
  return (
    <CreateGameForm
      brand={tBrand('name')}
      sports={playable.map((s) => ({
        id: s.id,
        label: tSports.has(s.id as SportKey) ? tSports(s.id as SportKey) : s.id,
        formats: ['fill_in', 'open_session'].filter((f) => (s.formats as string[]).includes(f)),
        // A pitch has positions; courts and nets do not.
        positions: s.id === 'football' || s.id === 'futsal',
      }))}
      limits={{
        capacityMin: GAME_LIMITS.capacityMin,
        capacityMax: GAME_LIMITS.capacityMax,
        positionMax: GAME_LIMITS.positionMax,
        cutoffMax: GAME_LIMITS.leaveCutoffMaxHours,
        cutoffDefault: GAME_LIMITS.leaveCutoffDefaultHours,
        priceMax: GAME_LIMITS.pricePerPersonMax,
      }}
      today={today}
      lastDay={lastDay}
      defaultDate={defaultDay(date, today, lastDay)}
      defaultSport={playable.find((s) => s.id === (sport ?? saved?.sports[0]))?.id}
      venue={venue && { slug: venue.slug, name: venue.name, at: venue.location }}
      area={area ? { lat: area.lat, lng: area.lng } : (onMap?.centre ?? null)}
      defaultAddress={
        area && area.city !== 'elsewhere'
          ? `${areaName}, ${tPlace(`cities.${area.city}`)}`
          : (areaName ?? (onMap ? await addressOf(onMap) : undefined))
      }
      defaultBands={asked ? bandsOf(asked) : undefined}
      // Only its end reaches the browser.
      account={account && account.accountNumber.slice(-4)}
      me={session.name}
      club={club}
      busy={agenda.filter(isLive).map((i) => ({
        day: vnDayKey(i.startsAt),
        sport: i.kind === 'match' ? i.matchSport : i.sport,
        from: i.startsAt.getTime(),
        to: i.endsAt?.getTime() ?? null,
      }))}
      now={now.getTime()}
    />
  )
}
