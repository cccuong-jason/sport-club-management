import { GAME_LIMITS, GAME_POSITIONS } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { CreateGameForm } from '@/components/games/CreateGameForm'
import { SportIcon } from '@/components/icons/Icon'
import { PageHeader } from '@/components/layout/page'
import { Link } from '@/i18n/routing'
import { loadPaymentAccount } from '@/lib/server/games'
import { loadSports } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

/** The sport's own colour on its tile (tokens `--sport-*`); a new sport takes `other`. */
const SPORT_TILE: Record<string, string> = {
  football: 'bg-sport-football',
  futsal: 'bg-sport-futsal',
  volleyball: 'bg-sport-volleyball',
  basketball: 'bg-sport-basketball',
  badminton: 'bg-sport-badminton',
  pickleball: 'bg-sport-pickleball',
  tennis: 'bg-sport-tennis',
  table_tennis: 'bg-sport-table-tennis',
}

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
  searchParams: Promise<{ date?: string }>
}) {
  const { date } = await searchParams
  const session = await requireSession()
  const [t, tSports, tMatch, sports, account] = await Promise.all([
    getTranslations('GameForm'),
    getTranslations('Sports'),
    getTranslations('Match'),
    loadSports(),
    loadPaymentAccount(session),
  ])
  type SportKey = Parameters<typeof tSports>[0]
  const playable = sports.filter((s) =>
    s.formats.some((f) => f === 'open_session' || f === 'fill_in'),
  )
  const club =
    session.ctx?.role === 'admin' && session.activeClub
      ? { name: session.activeClub.clubName }
      : null
  const now = new Date()
  return (
    <div className="space-y-10">
      <div>
        <Link
          href="/games"
          className="inline-flex items-center gap-1 text-sm font-semibold text-action-ink underline-offset-4 hover:underline"
        >
          {t('back')}
        </Link>
      </div>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <CreateGameForm
        sports={playable.map((s) => ({
          id: s.id,
          label: tSports.has(s.id as SportKey) ? tSports(s.id as SportKey) : s.id,
          formats: s.formats.filter((f) => f === 'open_session' || f === 'fill_in'),
          // A pitch has positions; courts and nets do not.
          positions: s.id === 'football' || s.id === 'futsal',
          icon: <SportIcon sport={s.id} className="size-5" />,
          tile: SPORT_TILE[s.id] ?? 'bg-sport-other',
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
        limits={{
          capacityMin: GAME_LIMITS.capacityMin,
          capacityMax: GAME_LIMITS.capacityMax,
          positionMax: GAME_LIMITS.positionMax,
          cutoffMax: GAME_LIMITS.leaveCutoffMaxHours,
          cutoffDefault: GAME_LIMITS.leaveCutoffDefaultHours,
          priceMax: GAME_LIMITS.pricePerPersonMax,
        }}
        defaultDate={defaultDay(date, now)}
        hasAccount={account !== null}
        club={club}
      />
    </div>
  )
}
