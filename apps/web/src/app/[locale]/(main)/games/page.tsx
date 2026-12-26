import { DISCOVERY_LIMITS } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { Drawn } from '@/components/art/Drawn'
import { noGames } from '@/components/art/scenes/noGames'
import { GamesMapShell } from '@/components/games-map/GamesMapShell'
import { DateStrip, EmptyArea, type StripDay } from '@/components/games-map/MapFilters'
import { weekdayDate } from '@/components/games-map/time'
import { centreOf } from '@/lib/cities'
import { boxAround, dateStrip, dayDate, fetchBox, listFacts, type MapBox } from '@/lib/games-map'
import {
  INITIAL_ASPECT,
  INITIAL_HALF_DEG,
  STRIP_DAYS,
  initialMapView,
  loadGamesMap,
  loadSportIds,
  parseBoxParam,
  parseFilters,
  type GamesFor,
} from '@/lib/server/games-map'
import { captainOf } from '@/lib/server/games'
import { toDeck } from '@/lib/server/games-deck'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { Link } from '@/i18n/routing'

/** "Create game" opens a game individual players join (ADR 0053), the web's create flow. */
const CREATE_HREF = '/games/new'

const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

/** The box twice as wide and tall (a zoom-out by one step on a map that cannot zoom). */
const zoomedOut = (b: MapBox): MapBox => {
  const h = (b.maxLat - b.minLat) / 2
  const w = (b.maxLng - b.minLng) / 2
  return { minLat: b.minLat - h, minLng: b.minLng - w, maxLat: b.maxLat + h, maxLng: b.maxLng + w }
}

/**
 * Whose games the list and the pins show, for a viewer who runs a team: theirs (games to join)
 * or their team's (match posts between teams). Links: they work without JavaScript, and the map
 * island keeps its view when one is followed (`data-nav="for"`).
 */
function WhoSwitch({
  label,
  current,
  links,
}: {
  label: string
  current: GamesFor
  links: readonly (readonly [GamesFor, { href: string; label: string }])[]
}) {
  return (
    <nav aria-label={label} className="who-switch">
      <ul>
        {links.map(([key, link]) => (
          <li key={key}>
            <a href={link.href} data-nav="for" aria-current={current === key ? 'page' : undefined}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

/**
 * Find a game (ADR 0055): open games on a map, with the list of match cards beside it (below
 * it in a sheet on phones). Everyone sees the games individual players join (ADR 0053); only a
 * viewer who runs a team sees the match posts between teams (owner rule from card v4), both
 * kinds by default, with "All / Per person / Team" to narrow (`for=me`, `for=team`). The URL holds the view and the filters, so a
 * view can be shared and the list works without JavaScript; the map island only changes the URL.
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{
    box?: string
    sport?: string
    day?: string
    for?: string
    /** From the landing (ADR 0063): where the map opens, and the player's own level. */
    area?: string
    level?: string
  }>
}) {
  const session = await requireSession()
  const asked = await searchParams
  // A first look opens on what they said suits them (ADR 0064); every link here says its own.
  const saved = Object.keys(asked).length ? null : await loadPreferences(session)
  const params = saved
    ? {
        ...asked,
        sport: saved.sports.length === 1 ? saved.sports[0] : undefined,
        level: saved.suitLevel ? String(saved.suitLevel) : undefined,
      }
    : asked
  const now = new Date()
  const [sports, locale, t, tSports, tGames] = await Promise.all([
    loadSportIds(),
    getLocale(),
    getTranslations('GamesMap'),
    getTranslations('Sports'),
    getTranslations('Games'),
  ])
  const filters = parseFilters(params, sports, now, captainOf(session) !== null)
  const view =
    parseBoxParam(params.box) ??
    boxAround(
      centreOf(params.area) ?? (await initialMapView(session)).centre,
      INITIAL_HALF_DEG,
      INITIAL_ASPECT,
    )
  const box = fetchBox(view, DISCOVERY_LIMITS.matchMaxBoxDeg)
  const data = await loadGamesMap(session, box, filters)

  // Filter links; the map island swaps in its current view when one is followed.
  const href = (next: {
    sport?: string | null
    day?: string | null
    for?: GamesFor
    level?: null
    box?: MapBox
  }) => {
    const f = { ...filters, ...next }
    const q = new URLSearchParams({ box: boxParam(next.box ?? view) })
    if (f.sport) q.set('sport', f.sport)
    if (f.day) q.set('day', f.day)
    if (f.for === 'me' || f.for === 'team') q.set('for', f.for)
    if (f.level) q.set('level', String(f.level))
    return `/${locale}/games?${q}`
  }
  const weekday = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'vi-VN', {
    weekday: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
  const near = dateStrip(now, STRIP_DAYS)
  // A later day, asked for by a link, stands at the end with its month: days are missing before it.
  const far = filters.day && !near.includes(filters.day) ? [filters.day] : []
  const strip: StripDay[] = [...near, ...far].map((key, i) => {
    const date = dayDate(key)
    return {
      key,
      weekday: i === 0 ? t('days.today') : weekday.format(date),
      day: key.slice(8, 10),
      month: far.includes(key) ? String(Number(key.slice(5, 7))) : null,
      label: i === 0 ? t('days.today') : weekdayDate(date.toISOString(), locale),
    }
  })
  const sportLabel = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id

  const [games, apart] = await Promise.all([
    toDeck(data.items, data, now),
    toDeck(data.elsewhere, data, now),
  ])
  const last = data.items.at(-1)

  return (
    <GamesMapShell
      title={tGames('title')}
      pins={data.pins}
      tally={data.tally}
      capped={data.capped}
      games={games}
      until={data.more && last ? listFacts(last).startsAt : null}
      apart={apart}
      loadedBox={box}
      viewBox={view}
      filters={filters}
      sports={[null, ...sports].map((id) => ({
        id,
        href: href({ sport: id }),
        label: id === null ? t('sports.all') : sportLabel(id),
      }))}
      dayFilter={
        <DateStrip
          days={strip}
          current={filters.day}
          href={href}
          label={t('days.label')}
          allLabel={t('days.all')}
        />
      }
      days={strip.map(({ key, label }) => ({ key, label }))}
      nowIso={now.toISOString()}
      maxBoxDeg={DISCOVERY_LIMITS.matchMaxBoxDeg}
      create={
        <Link href={CREATE_HREF} className="btn btn-primary px-4">
          {t('create')}
        </Link>
      }
      unplaced={data.unplaced}
      more={data.more}
      empty={
        <EmptyArea
          // Still: this page has no script to spare.
          figure={<Drawn pic={noGames()} />}
          key="empty"
          title={
            filters.day
              ? t('empty.titleDay', {
                  day: strip.find((d) => d.key === filters.day)?.label ?? filters.day,
                })
              : t('empty.title')
          }
          body={t('empty.body')}
          zoomOut={{ href: href({ box: zoomedOut(view) }), label: t('empty.zoomOut') }}
          allDays={filters.day ? { href: href({ day: null }), label: t('empty.allDays') } : null}
          allSports={
            filters.sport ? { href: href({ sport: null }), label: t('empty.allSports') } : null
          }
          create={{ href: CREATE_HREF, label: t('create') }}
        />
      }
      who={
        <>
          {filters.level && (
            <p className="deck-hint">
              {t('level.only', { level: t(`level.${filters.level}`) })}{' '}
              <a
                href={href({ level: null })}
                className="font-semibold underline underline-offset-4"
              >
                {t('level.all')}
              </a>
            </p>
          )}
          {filters.for && (
            <WhoSwitch
              label={tGames('filters.who')}
              current={filters.for}
              links={[
                ['all', { href: href({ for: 'all' }), label: tGames('filters.forAll') }],
                ['me', { href: href({ for: 'me' }), label: tGames('filters.forMe') }],
                ['team', { href: href({ for: 'team' }), label: tGames('filters.forTeam') }],
              ]}
            />
          )}
        </>
      }
      plainList={
        // The deck needs JavaScript to open its cards; without it the games are plain links.
        <noscript key="plain">
          <h3 className="deck-title mt-4">{t('deck.noScript')}</h3>
          <ul>
            {[...games, ...apart].map((g) => (
              <li key={g.id} className="py-2">
                {g.plain.href ? (
                  <a href={`/${locale}${g.plain.href}`}>{g.plain.name}</a>
                ) : (
                  g.plain.name
                )}
                , {g.plain.venue}
              </li>
            ))}
          </ul>
        </noscript>
      }
    />
  )
}
