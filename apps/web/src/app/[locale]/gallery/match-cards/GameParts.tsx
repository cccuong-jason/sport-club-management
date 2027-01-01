import { getLocale, getTranslations } from 'next-intl/server'
import { DayStrip } from '@/components/game/DayStrip'
import { GameCell } from '@/components/game/GameCell'
import { GameRow } from '@/components/game/GameRow'
import { NumberTiles } from '@/components/game/NumberTiles'
import { OpenGame } from '@/components/game/OpenGame'
import { PlayerShirts } from '@/components/game/PlayerShirts'
import { formatDayMonth, formatFullDate, formatWeekday, formatWeekdayName } from '@/lib/format'

const SPORTS = [
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
  'other',
] as const
const DAY = 86_400_000

/** The parts for games on Home, My schedule and Find a game (components/game), every sport and state. */
export async function GameParts({ now }: { now: Date }) {
  const [t, tMatch, tHome, tSports, tFormats, locale] = await Promise.all([
    getTranslations('GameParts'),
    getTranslations('Match'),
    getTranslations('Home'),
    getTranslations('Sports'),
    getTranslations('Match.titles'),
    getLocale(),
  ])
  const at = (days: number) => new Date(now.getTime() + days * DAY)
  const date = (days: number) =>
    `${formatWeekdayName(at(days), locale)} ${formatDayMonth(at(days), locale)}`
  const left = tMatch('status.placesLeft', { count: 7 })
  const venue = tMatch('venueTbc')
  const shirts = (taken: number, capacity: number, mine: 'in' | null = null) => (
    <PlayerShirts
      taken={taken}
      capacity={capacity}
      mine={mine}
      label={tMatch('card.places', { taken, capacity })}
    />
  )
  const confirm = (
    <button type="button" className="btn btn-secondary btn-small">
      {t('confirm')}
    </button>
  )
  return (
    <div className="grid gap-4" data-gallery="game">
      <NumberTiles
        label={tHome('week.title')}
        tiles={[
          { value: 8, label: tMatch('card.people') },
          { value: 1, label: t('waiting').toLocaleLowerCase(), waiting: true },
        ]}
      />
      <DayStrip
        label={tHome('week.title')}
        current="1"
        days={Array.from({ length: 7 }, (_, i) => ({
          id: `${i}`,
          top: formatWeekday(at(i), locale),
          bottom: formatDayMonth(at(i), locale).slice(0, 2),
          say: formatFullDate(at(i), locale),
          href: '/home',
          wide: i > 4,
        }))}
      />
      <div className="grid grid-cols-7 gap-1 lg:gap-2">
        {(['plain', 'waiting', 'next', 'past'] as const).map((tone, i) => (
          <GameCell
            key={tone}
            tone={tone}
            say={tone}
            game={{
              sport: SPORTS[i]!,
              time: '19:30',
              place: venue,
              count: i === 1 ? t('several', { count: 2 }) : undefined,
            }}
          />
        ))}
        <GameCell game={{ sport: 'tennis', time: '07:00', place: venue, cancelled: true }} />
        <GameCell />
        <GameCell />
        {(['plain', 'waiting', 'next', 'past'] as const).map((tone, i) => (
          <GameCell
            key={tone}
            day={i + 1}
            tone={tone}
            say={tone}
            game={{ sport: SPORTS[i + 4]!, time: '19:30', place: venue }}
          />
        ))}
        <GameCell day={5} today />
        <GameCell day={6} />
        <GameCell day={31} outside />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ul className="panel game-list">
          <GameRow
            sport="pickleball"
            sportName={tSports('pickleball')}
            time="07:00"
            date={date(1)}
            place={venue}
            note={t('heldUntil', { time: '20:48' })}
            waiting={t('waiting')}
            action={confirm}
          />
          {(['fill_in', 'doubles'] as const).map((f, i) => (
            <GameRow
              key={f}
              sport={SPORTS[i * 4]!}
              sportName={tSports(SPORTS[i * 4]!)}
              time="19:00"
              date={date(i + 2)}
              title={tFormats(f)}
              place={venue}
              distance="2,4 km"
              left={left}
              off={i === 1}
            />
          ))}
        </ul>
        <ul className="panel game-list max-w-[23rem]">
          <GameRow
            sport="basketball"
            sportName={tSports('basketball')}
            time="18:30"
            date={date(4)}
            title={tFormats('open_session')}
            place={venue}
            distance="12,4 km"
            left={left}
          />
          <GameRow
            sport="football"
            sportName={tSports('football')}
            time=""
            date={date(5)}
            place={venue}
          />
        </ul>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SPORTS.map((sport, i) => (
          <OpenGame
            key={sport}
            sport={sport}
            sportName={tSports(sport)}
            time="21:00"
            date={date(i)}
            title={tFormats('open_session')}
            place={venue}
            distance=", 1,4 km"
            off={i === 7}
            shirts={shirts(5, i === 1 ? 22 : 12, i === 0 ? 'in' : null)}
            count={left}
          >
            <button type="button" className="btn btn-primary">
              {tMatch('cta.join')}
            </button>
            <button type="button" className="btn btn-secondary">
              {tHome('next.directions')}
            </button>
          </OpenGame>
        ))}
      </div>
    </div>
  )
}
