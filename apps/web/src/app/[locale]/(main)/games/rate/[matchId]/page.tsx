import { PLAYER_ATTRIBUTES } from '@scm/contract'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { RateTeammate } from '@/components/player/RateTeammate'
import { PageHeader } from '@/components/layout/page'
import { formatDateTime } from '@/lib/format'
import { activeClubs, loadMatchRatings } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata() {
  const t = await getTranslations('PlayerCard.ratings')
  return { title: t('teammates') }
}

/**
 * Rate the teammates of a finished match (ADR 0039), from Home's last-match band. Core decides
 * who may rate whom and until when; a rating can be changed until the window closes.
 */
export default async function RatePage({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params
  if (!UUID.test(matchId)) notFound()
  const session = await requireSession()
  const views = await Promise.all(
    activeClubs(session).map(async ({ ctx }) => ({
      clubId: ctx.clubId,
      view: await loadMatchRatings(ctx, matchId),
    })),
  )
  // The viewer played for one side; the club they played for is the one with people to rate.
  const mine = views.find((v) => v.view && v.view.rateable.length > 0)
  if (!mine?.view) notFound()
  const { view, clubId } = mine
  const [t, locale] = await Promise.all([getTranslations('PlayerCard.ratings'), getLocale()])
  const mates = view.rateable.filter((r) => r.relation === 'teammate')
  const given = new Map(view.given.map((g) => [g.entryId, g]))

  return (
    <>
      <PageHeader title={t('teammates')} />
      {!view.open ? (
        <p className="rounded-card bg-surface p-6">{t('closed')}</p>
      ) : (
        <div className="mt-4 max-w-3xl space-y-5">
          <div className="space-y-1">
            <p>
              {t('scale')} {t('anonymous')}
            </p>
            <p className="text-sm text-muted-foreground">
              {t('teammatesLeft', { count: view.teammatesLeft })}
              {view.closesAt &&
                `. ${t('closesAt', { date: formatDateTime(view.closesAt, locale) })}`}
            </p>
          </div>
          {mates.map((m) => {
            const g = given.get(m.entryId)
            // Without a rating left, only the ones already given can change.
            if (!g && view.teammatesLeft === 0) return null
            return (
              <RateTeammate
                key={m.entryId}
                clubId={clubId}
                matchId={matchId}
                entryId={m.entryId}
                name={m.displayName ?? ''}
                scores={PLAYER_ATTRIBUTES.map((id) => ({ id, value: g?.[id] ?? null }))}
              />
            )
          })}
        </div>
      )}
    </>
  )
}
