import { getLocale, getTranslations } from 'next-intl/server'
import { ScheduleAnswer } from '@/components/games/ScheduleAnswer'
import { Panel } from '@/components/layout/parts'
import { GameRow } from '@/components/play/GameRow'
import { Status } from '@/components/play/Status'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime, isSport } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
import { weekdayKey } from '@/lib/week'
import type { TeamNextMatch } from '@/lib/server/team'

/**
 * The team's next agreed match and how many of the team are going (never "out of" anything). While the
 * viewer has not answered it waits for them, and the answer is in it.
 */
export async function NextMatchPanel({
  m,
  clubId,
  members,
}: {
  m: TeamNextMatch
  clubId: string
  /** How many could go. */
  members: number
}) {
  const now = new Date()
  const [t, tl, tDay, tMatch, tSports, tDays, tEvents, locale] = await Promise.all([
    getTranslations('Team.next'),
    getTranslations('Lead.team'),
    getTranslations('Match.day'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getTranslations('Calendar.weekdays'),
    getTranslations('Events'),
    getLocale(),
  ])
  const c = kickoffCountdown(m.startsAt, now)
  const title = m.opponent ? t('against', { opponent: m.opponent }) : t('noOpponent')
  return (
    <Panel
      id="next"
      title={t('title')}
      text={
        m.going === null
          ? undefined
          : m.going === 0
            ? tl('nextNone')
            : tl(m.going < members ? 'next' : 'nextAll', { accepted: m.going })
      }
      tone={m.mine === 'pending' ? 'attention' : undefined}
      aside={
        c && (
          <b className="panel-key">
            {c.key === 'days' || c.key === 'hours' ? t(c.key, { count: c.count }) : tDay(c.key)}
          </b>
        )
      }
    >
      <ul className="game-rows">
        <GameRow
          sport={m.sport}
          sportName={isSport(m.sport) ? tSports(m.sport) : m.sport}
          time={formatTime(m.startsAt, locale)}
          day={`${tDays(weekdayKey(m.startsAt))} ${formatDayMonth(m.startsAt, locale)}`}
          title={title}
          kind={tEvents('type.match')}
          place={m.venue ?? tMatch('venueTbc')}
          status={
            m.mine &&
            m.mine !== 'pending' && (
              <Status tone={m.mine === 'going' ? 'ok' : 'off'}>{t(`mine.${m.mine}`)}</Status>
            )
          }
          wrap={(row) => (
            <Link href="/games/mine" className="game-row" data-next-match>
              {row}
            </Link>
          )}
        />
      </ul>
      {m.mine === 'pending' && (
        // The page's main action stands in the dock.
        <ScheduleAnswer kind="match" clubId={clubId} id={m.id} title={title} main={false} />
      )}
    </Panel>
  )
}
