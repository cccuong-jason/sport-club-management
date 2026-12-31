import type { ReactNode } from 'react'
import { getLocale, getTranslations } from 'next-intl/server'
import type { PlaceState } from '@scm/contract'
import { Icon } from '@/components/icons/Icon'
import { GameRow } from '@/components/play/GameRow'
import { Status, type StatusTone } from '@/components/play/Status'
import { formatDayMonth } from '@/lib/format'
import type { DeckGame } from '@/lib/games-deck'
import { pinFor, type MapPin } from '@/lib/games-map'
import type { MapArea } from '@/lib/server/map-area'
import { weekdayKey } from '@/lib/week'
import { AreaMark } from './AreaMark'
import '@/styles/map-areas.css'

/*
 * The Games page's sheet over a chosen area (ADR 0067), drawn on the server: plain links that work
 * without JavaScript. The map island turns `data-nav="area"`, `data-game`, `data-picker` and
 * `data-filters` into its own moves (GamesMapShell).
 */

/** The heading's id: the keyboard comes here when another area is chosen. */
export const AREA_HEADING = 'area-name'

/** The area's shape, its name, what is on, and the filters. */
export async function AreaHead({
  area,
  summary,
  besideNames,
  activeFilters,
}: {
  area: MapArea
  summary: string
  /** The neighbours in words: the outline for somebody who does not see the map. */
  besideNames: string
  activeFilters: number
}) {
  const t = await getTranslations('GamesMap')
  const drawn = !area.frame
    ? t('area.noOutline', { name: area.label })
    : besideNames
      ? t('area.drawn', { name: area.label, beside: besideNames })
      : t('area.drawnAlone', { name: area.label })
  return (
    <div className="area-head">
      <div className="area-title" data-long={area.title.length > 12 || undefined}>
        <AreaMark mark={area.mark} />
        <div>
          <h2 id={AREA_HEADING} tabIndex={-1}>
            {area.title}
          </h2>
          <p>{summary}</p>
          <p className={area.frame ? 'sr-only' : undefined}>{drawn}</p>
        </div>
        <button
          type="button"
          data-filters
          aria-haspopup="dialog"
          aria-label={
            activeFilters > 0
              ? `${t('filters.open')}, ${t('filters.active', { count: activeFilters })}`
              : t('filters.open')
          }
          data-on={activeFilters > 0 || undefined}
          className="area-filters"
        >
          <Icon name="settings" className="size-5" />
        </button>
      </div>
      {area.kind === 'province' && (
        <button
          type="button"
          data-picker
          aria-haspopup="dialog"
          className="btn btn-secondary w-full"
        >
          {t('area.choose')}
        </button>
      )}
    </div>
  )
}

const HELD: Partial<Record<PlaceState, readonly [StatusTone, 'joined' | HeldKey]>> = {
  confirmed: ['ok', 'joined'],
  offered: ['todo', 'offered'],
  waitlisted: ['wait', 'waitlisted'],
  requested: ['wait', 'requested'],
}
type HeldKey = 'offered' | 'waitlisted' | 'requested'

/** The games inside a ward, soonest first, a row each. */
export async function AreaGames({
  label,
  games,
  pins,
  myPlaces,
}: {
  label: string
  games: readonly DeckGame[]
  pins: readonly MapPin[]
  myPlaces: Record<string, PlaceState | null>
}) {
  const [t, tMatch, tRow, tDay, tSports, locale] = await Promise.all([
    getTranslations('GamesMap'),
    getTranslations('Match'),
    getTranslations('Games.schedule.row'),
    getTranslations('Calendar.weekdays'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const sportOf = (id: string) => (tSports.has(id as 'football') ? tSports(id as 'football') : id)
  const stateOf = (g: DeckGame): [StatusTone, string] => {
    const place = myPlaces[g.id]
    const mine = place && HELD[place]
    if (mine) return [mine[0], tMatch(`status.${mine[1]}`)]
    if (g.kind === 'match') return ['wait', t('area.seeksTeam')]
    const left = g.capacity === null ? 0 : g.capacity - g.taken
    return left > 0
      ? ['wait', tMatch('status.placesLeft', { count: left })]
      : ['off', tMatch('status.full')]
  }
  return (
    <ul aria-label={label} className="game-rows area-games">
      {games.map((g) => {
        const pin = g.at && pinFor(pins, { venueId: g.venueId, location: g.at })
        const at = new Date(g.startsAt)
        const [tone, words] = stateOf(g)
        const opens = { 'data-game': g.id, 'data-place': pin?.key, className: 'game-row' }
        return (
          <GameRow
            key={g.id}
            sport={g.sport}
            sportName={sportOf(g.sport)}
            time={g.time}
            day={`${tDay(weekdayKey(at))} ${formatDayMonth(at, locale)}`}
            title={g.kind === 'match' ? g.host : tRow('gameOf', { host: g.host })}
            kind={g.row.kind}
            place={tRow('until', { place: g.plain.venue, time: g.row.until })}
            status={<Status tone={tone}>{words}</Status>}
            wrap={(row) =>
              g.plain.href ? (
                <a href={g.plain.href} {...opens}>
                  {row}
                </a>
              ) : (
                <button type="button" {...opens}>
                  {row}
                </button>
              )
            }
          />
        )
      })}
    </ul>
  )
}

/** Nobody plays here yet: what will happen, and where else to look. */
export function NoGames({
  figure,
  title,
  body,
  children,
}: {
  figure: ReactNode
  title: string
  body: string
  /** The ways on: links and the way to create a game. */
  children: ReactNode
}) {
  return (
    <div className="area-none">
      {figure}
      <h3>{title}</h3>
      <p>{body}</p>
      <div>{children}</div>
    </div>
  )
}

/** The areas next to this one, the longest border first, and the way to any other. */
export async function AreaBeside({
  title,
  areas,
  children,
}: {
  title: string
  areas: { code: string; name: string; label: string; href: string; mark: MapArea['mark'] }[]
  children?: ReactNode
}) {
  return (
    <div className="area-beside">
      {areas.length > 0 && (
        <section aria-labelledby="area-beside">
          <h3 id="area-beside">{title}</h3>
          <ul className="area-tiles">
            {areas.map((a) => (
              <li key={a.code}>
                <a href={a.href} data-nav="area" aria-label={a.label}>
                  <AreaMark mark={a.mark} />
                  <span>{a.name}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {children}
    </div>
  )
}
