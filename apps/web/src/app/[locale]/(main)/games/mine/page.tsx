import { getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { AgendaList } from '@/components/games/GameLists'
import { AsideLink, EmptyState, PageHeader, Section } from '@/components/layout/page'
import { isCancelled, loadAgenda } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { WEEK_DAYS, dayStart, shiftDay, vnDayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

const DAYS = 30

/**
 * The player's upcoming matches, sessions and games across every team, soonest first: the next
 * seven days, then the rest of the thirty. The headline counts what is on, not what was called off.
 */
export default async function MyGamesPage() {
  const session = await requireSession()
  const [t, tShell, tMap, agenda] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    getTranslations('MyMap'),
    loadAgenda(session, DAYS),
  ])
  const now = new Date()
  const weekEnd = dayStart(shiftDay(vnDayKey(now), WEEK_DAYS))
  const week = agenda.filter((i) => i.startsAt < weekEnd)
  const later = agenda.filter((i) => i.startsAt >= weekEnd)
  const activeClubId = session.ctx?.clubId ?? null

  return (
    <div className="space-y-10">
      <div>
        <PageHeader
          title={t('mineHeadline', {
            count: week.filter((i) => !isCancelled(i)).length,
            days: WEEK_DAYS,
          })}
          // The month is the active club's calendar with the player's own games on it.
          aside={
            <>
              <AsideLink href="/games/mine/map">{tMap('link')}</AsideLink>
              {session.ctx && <AsideLink href="/calendar">{t('wholeMonth')}</AsideLink>}
            </>
          }
        />
        <div className="mt-6">
          {agenda.length === 0 ? (
            <EmptyState
              picture={<Art scene="bench" />}
              title={t('mineEmpty')}
              action={{ href: '/games', label: tShell('actions.findGame') }}
            />
          ) : week.length === 0 ? null : (
            <AgendaList items={week} activeClubId={activeClubId} now={now} />
          )}
        </div>
      </div>
      {later.length > 0 && (
        <Section id="later" title={t('mineLater')}>
          <AgendaList items={later} activeClubId={activeClubId} now={now} />
        </Section>
      )}
    </div>
  )
}
