import { getLocale, getTranslations } from 'next-intl/server'
import { ScheduleAnswer } from '@/components/games/ScheduleAnswer'
import { DateBlock, Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatTime } from '@/lib/format'
import { kickoffCountdown } from '@/lib/kickoff'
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
  const [t, tl, tDay, tMatch, locale] = await Promise.all([
    getTranslations('Team.next'),
    getTranslations('Lead.team'),
    getTranslations('Match.day'),
    getTranslations('Match'),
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
      <div className="agenda">
        <Link href="/games/mine" className="agenda-row" data-next-match>
          <DateBlock
            date={m.startsAt}
            locale={locale}
            now={now}
            state={m.mine === 'going' ? 'accepted' : undefined}
          />
          <span className="agenda-text">
            <span className="agenda-time">{formatTime(m.startsAt, locale)}</span>
            <span className="agenda-title">{title}</span>
            <span className="agenda-place">{m.venue ?? tMatch('venueTbc')}</span>
            {m.mine && m.mine !== 'pending' && (
              <span className="agenda-state" data-mine={m.mine}>
                {t(`mine.${m.mine}`)}
              </span>
            )}
          </span>
        </Link>
      </div>
      {m.mine === 'pending' && (
        // The page's main action stands in the dock.
        <ScheduleAnswer kind="match" clubId={clubId} id={m.id} title={title} main={false} />
      )}
    </Panel>
  )
}
