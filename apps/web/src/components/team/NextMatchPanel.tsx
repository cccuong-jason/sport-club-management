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
export async function NextMatchPanel({ m, clubId }: { m: TeamNextMatch; clubId: string }) {
  const [t, tDay, tMatch, locale] = await Promise.all([
    getTranslations('Team.next'),
    getTranslations('Match.day'),
    getTranslations('Match'),
    getLocale(),
  ])
  const c = kickoffCountdown(m.startsAt, new Date())
  const title = m.opponent ? t('against', { opponent: m.opponent }) : t('noOpponent')
  return (
    <Panel
      id="next"
      title={t('title')}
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
          <DateBlock date={m.startsAt} locale={locale} />
          <span className="agenda-text">
            <span className="agenda-time">{formatTime(m.startsAt, locale)}</span>
            <span className="agenda-title">{title}</span>
            <span className="agenda-place">{m.venue ?? tMatch('venueTbc')}</span>
            {(m.going !== null || m.mine) && (
              <span className="agenda-state" data-mine={m.mine ?? undefined}>
                {[
                  m.going !== null && t('going', { count: m.going }),
                  m.mine && m.mine !== 'pending' && t(`mine.${m.mine}`),
                ]
                  .filter(Boolean)
                  .join('. ')}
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
