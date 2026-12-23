import { getLocale, getTranslations } from 'next-intl/server'
import { AsideLink } from '@/components/layout/AsideLink'
import { SportBall, SportCourt, sportStyle } from '@/components/sport-art/SportArt'
import { formatDayMonth, formatTime } from '@/lib/format'
import type { TeamNextMatch } from '@/lib/server/team'
import { weekdayKey } from '@/lib/week'

/** The team's next agreed match and how many of the team are going (never "out of" anything). */
export async function NextMatchPanel({ m }: { m: TeamNextMatch }) {
  const [t, tDay, tMatch, locale] = await Promise.all([
    getTranslations('Team.next'),
    getTranslations('Home.weekday'),
    getTranslations('Match'),
    getLocale(),
  ])
  return (
    <article style={sportStyle(m.sport)} className="next-panel" data-next-match>
      <SportCourt sport={m.sport} />
      <SportBall sport={m.sport} size={148} />
      <p>
        <span className="block text-sm font-medium">{tDay(weekdayKey(m.startsAt))}</span>
        <span className="next-panel-num">{formatDayMonth(m.startsAt, locale)}</span>
      </p>
      <p className="next-panel-num self-end">{formatTime(m.startsAt, locale)}</p>
      <div className="next-panel-text min-w-0">
        <h3 className="break-words text-lg font-semibold leading-snug">
          {m.opponent ? t('against', { opponent: m.opponent }) : t('noOpponent')}
        </h3>
        <p>{m.venue ?? tMatch('venueTbc')}</p>
        {m.going !== null && (
          <p className="font-semibold" data-going>
            {t('going', { count: m.going })}
          </p>
        )}
        <p className="mt-1">
          <AsideLink href="/games/mine">{t('schedule')}</AsideLink>
        </p>
      </div>
    </article>
  )
}
