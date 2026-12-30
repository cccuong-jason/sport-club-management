import { GAME_LIMITS, GAME_POSITIONS } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { Fragment } from 'react'
import { Court } from '@/components/brand/Court'
import { Art } from '@/components/art/Art'
import { castFor } from '@/components/art/pick'
import { CreateGameForm } from '@/components/games/CreateGameForm'
import { AsideLink } from '@/components/layout/AsideLink'
import { AREAS } from '@/lib/cities'
import { bandsOf, parseLevel } from '@/lib/finder'
import { loadHostRecord, loadPaymentAccount, viewerLevel } from '@/lib/server/games'
import { loadSports } from '@/lib/server/player'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { loadListedVenue } from '@/lib/server/listed-venue'

export async function generateMetadata() {
  const t = await getTranslations('GameForm')
  return { title: t('title') }
}

const VN_OFFSET_MS = 7 * 3_600_000

/** A day in Vietnam as yyyy-mm-dd, `days` after today. */
function vnDay(now: Date, days: number): string {
  return new Date(now.getTime() + VN_OFFSET_MS + days * 86_400_000).toISOString().slice(0, 10)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The form's date: the day Home's week asked for (`?date=`, today or later), else tomorrow. The
 * strings compare as dates because both are yyyy-mm-dd.
 */
function defaultDay(asked: string | undefined, now: Date): string {
  return asked && DAY.test(asked) && asked >= vnDay(now, 0) ? asked : vnDay(now, 1)
}

/**
 * Open a game individual players join (ADR 0053): sport, format, venue, time, places or
 * positions, price per person, join mode, leave cut-off, level and gender mix. Options come
 * from the server (sports table, contract limits), so the zod contract stays off the client.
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
  const [t, tSports, tMatch, sports, account, reliability, level, saved, venue] = await Promise.all(
    [
      getTranslations('GameForm'),
      getTranslations('Sports'),
      getTranslations('Match'),
      loadSports(),
      loadPaymentAccount(session),
      loadHostRecord(session),
      viewerLevel(session),
      loadPreferences(session),
      loadListedVenue(venueId),
    ],
  )
  type SportKey = Parameters<typeof tSports>[0]
  const playable = sports.filter((s) =>
    s.formats.some((f) => f === 'open_session' || f === 'fill_in'),
  )
  const club =
    session.ctx?.role === 'admin' && session.activeClub
      ? { name: session.activeClub.clubName }
      : null
  const now = new Date()
  // Addresses are written in Vietnamese in either language, and core reads the district from them.
  const area = AREAS.find((a) => a.id === areaId)
  const tPlace = await getTranslations({ locale: 'vi', namespace: 'Landing' })
  const areaName = area && tPlace(`areas.${area.id}` as 'areas.quan-1')
  const asked = parseLevel(levelId)
  return (
    <div>
      <AsideLink href="/games">{t('back')}</AsideLink>
      <h1 className="page-title mb-6 mt-4">{t('pickSport')}</h1>
      <CreateGameForm
        sports={playable.map((s) => ({
          id: s.id,
          label: tSports.has(s.id as SportKey) ? tSports(s.id as SportKey) : s.id,
          formats: s.formats.filter((f) => f === 'open_session' || f === 'fill_in'),
          // A pitch has positions; courts and nets do not.
          positions: s.id === 'football' || s.id === 'futsal',
        }))}
        formats={[
          {
            id: 'open_session',
            label: tMatch('formats.open_session'),
            hint: t('formatHint.open_session'),
          },
          { id: 'fill_in', label: tMatch('formats.fill_in'), hint: t('formatHint.fill_in') },
        ]}
        positions={GAME_POSITIONS.map((p) => ({ id: p, label: t(`positionNames.${p}`) }))}
        // Drawn by the server, so the drawing stays out of the form's bundle.
        kits={Object.fromEntries(
          playable.map((s) => [
            s.id,
            <Fragment key={s.id}>
              <Court sport={s.id} />
              <Art sport={s.id} who={castFor(`new ${s.id}`)[0]!} />
            </Fragment>,
          ]),
        )}
        limits={{
          capacityMin: GAME_LIMITS.capacityMin,
          capacityMax: GAME_LIMITS.capacityMax,
          positionMax: GAME_LIMITS.positionMax,
          cutoffMax: GAME_LIMITS.leaveCutoffMaxHours,
          cutoffDefault: GAME_LIMITS.leaveCutoffDefaultHours,
          priceMax: GAME_LIMITS.pricePerPersonMax,
        }}
        defaultDate={defaultDay(date, now)}
        defaultSport={playable.find((s) => s.id === (sport ?? saved?.sports[0]))?.id}
        venue={venue && { id: venue.id, name: venue.name }}
        defaultAddress={
          venue?.address ??
          (area && area.city !== 'elsewhere'
            ? `${areaName}, ${tPlace(`cities.${area.city}`)}`
            : areaName)
        }
        defaultBands={asked ? bandsOf(asked) : undefined}
        hasAccount={account !== null}
        me={{ name: session.name, reliability }}
        club={club}
        level={level}
        now={now.getTime()}
      />
    </div>
  )
}
