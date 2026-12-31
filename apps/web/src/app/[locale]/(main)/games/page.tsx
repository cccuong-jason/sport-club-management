import { DISCOVERY_LIMITS } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { Drawn } from '@/components/art/Drawn'
import { noGames } from '@/components/art/scenes/noGames'
import { AreaBeside, AreaGames, AreaHead, NoGames } from '@/components/games-map/AreaSheet'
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
  type Where,
} from '@/lib/server/games-map'
import { captainOf, loadGame } from '@/lib/server/games'
import { toDeck } from '@/lib/server/games-deck'
import {
  areaNames,
  cityOfCode,
  countPerUnit,
  loadMapArea,
  provinceCode,
  unitKinds,
} from '@/lib/server/map-area'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { Link } from '@/i18n/routing'

/** "Create game" opens a game individual players join (ADR 0053), the web's create flow. */
const CREATE_HREF = '/games/new'

/** Neighbours shown as tiles: one row. */
const BESIDE = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
    <nav aria-label={label} className="segmented who-switch">
      {links.map(([key, link]) => (
        <a
          key={key}
          href={link.href}
          data-nav="for"
          aria-current={current === key ? 'page' : undefined}
        >
          {link.label}
        </a>
      ))}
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
 *
 * `area` is a GSO code (ADR 0067): the games inside that ward's or province's real outline, in place of
 * a box. `to` opens the way to one game.
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{
    box?: string
    sport?: string
    day?: string
    for?: string
    /** A GSO code (ADR 0067), or from the landing (ADR 0063) a name: where the map opens. */
    area?: string
    /** The game to show the way to, and its link's token when it is not listed. */
    to?: string
    t?: string
    /** From the landing: the player's own level. */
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
  const [sports, locale, t, tSports, tGames, tLead] = await Promise.all([
    loadSportIds(),
    getLocale(),
    getTranslations('GamesMap'),
    getTranslations('Sports'),
    getTranslations('Games'),
    getTranslations('Lead.games'),
  ])
  const filters = parseFilters(params, sports, now, captainOf(session) !== null)
  const [area, target] = await Promise.all([
    loadMapArea(params.area),
    params.to && UUID.test(params.to) ? loadGame(session, params.to, params.t) : null,
  ])
  const view =
    area?.frame ??
    parseBoxParam(params.box) ??
    boxAround(
      target?.venue.location ??
        area?.centre ??
        centreOf(params.area) ??
        cityOfCode(params.area) ??
        (await initialMapView(session)).centre,
      INITIAL_HALF_DEG,
      INITIAL_ASPECT,
    )
  const box = area?.frame ?? fetchBox(view, DISCOVERY_LIMITS.matchMaxBoxDeg)
  const where: Where = area ? { area: area.code } : { box }
  const data = await loadGamesMap(session, where, filters)

  // Filter links; the map island swaps in its current view when one is followed.
  const href = (next: {
    sport?: string | null
    day?: string | null
    for?: GamesFor
    level?: null
    box?: MapBox
    area?: string
  }) => {
    const f = { ...filters, ...next }
    const code = next.area ?? (next.box ? undefined : area?.code)
    const q = new URLSearchParams(code ? { area: code } : { box: boxParam(next.box ?? view) })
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

  const [games, apart, trip] = await Promise.all([
    toDeck(data.items, data, now),
    // Games with no position stand in no area.
    area ? [] : toDeck(data.elsewhere, data, now),
    target
      ? toDeck(
          [{ kind: 'game', game: { game: target, distanceM: null } }],
          {
            ...data,
            myPlaces: { [target.id]: target.myPlace?.state ?? null },
            hosting: target.viewerRole === 'organiser' ? [target.id] : [],
          },
          now,
        )
      : [],
  ])
  const last = data.items.at(-1)
  const areaSheet = area && (await drawArea())

  /** The sheet over a chosen area: its head, and what stands before and after its games. */
  async function drawArea() {
    const a = area!
    const names = await areaNames()
    const day = filters.day && (strip.find((d) => d.key === filters.day)?.label ?? filters.day)
    const city = a.kind === 'province'
    const kinds = new Set(a.neighbours.map((n) => n.kind))
    let summary = a.province
    if (city) {
      const units = await countPerUnit(data.pins.map((p) => ({ at: p.location, sports: p.sports })))
      const kindsWithGames = await unitKinds(units.map((u) => u.code))
      summary = t('area.summaryCity', { units: units.length, kind: kindsWithGames })
    }
    // A ward's games fit a short list; more than a page of them, or a city's, are browsed by sport.
    const rows = !city && !data.more && !data.capped
    return {
      rows,
      head: (
        <AreaHead
          area={a}
          summary={summary}
          besideNames={a.neighbours.map(names.label).join(', ')}
          activeFilters={(filters.sport ? 1 : 0) + (filters.day ? 1 : 0)}
        />
      ),
      games: rows && games.length > 0 && (
        <AreaGames
          label={t('area.games', { name: a.label })}
          games={games}
          pins={data.pins}
          now={now}
          myPlaces={data.myPlaces}
        />
      ),
      none: (
        <NoGames
          figure={<Drawn pic={noGames()} />}
          title={
            day
              ? t('area.empty.titleDay', { name: a.title, day })
              : t('area.empty.title', { name: a.title })
          }
          body={tLead('emptyArea')}
        >
          {!city && (
            <a
              href={href({ area: provinceCode(a.provinceId) })}
              data-nav="area"
              className="btn btn-primary"
            >
              {t('area.whole', { name: a.province })}
            </a>
          )}
          {filters.day && (
            <a href={href({ day: null })} data-nav="day" className="btn btn-secondary">
              {t('empty.allDays')}
            </a>
          )}
          {filters.sport && (
            <a href={href({ sport: null })} data-nav="sport" className="btn btn-secondary">
              {t('empty.allSports')}
            </a>
          )}
          <Link href={CREATE_HREF} className="btn btn-secondary">
            {t('create')}
          </Link>
        </NoGames>
      ),
      after: (
        <AreaBeside
          title={t('area.beside', { kind: kinds.size === 1 ? [...kinds][0]! : 'other' })}
          areas={a.neighbours.slice(0, BESIDE).map((n) => ({
            code: n.code,
            name: names.title(n),
            label: names.label(n),
            href: href({ area: n.code }),
            mark: n.mark,
          }))}
        >
          {!city && (
            <button
              type="button"
              data-picker
              aria-haspopup="dialog"
              className="btn btn-secondary area-change"
            >
              {t('area.change')}
            </button>
          )}
        </AreaBeside>
      ),
    }
  }

  return (
    <GamesMapShell
      title={tGames('title')}
      pins={data.pins}
      tally={data.tally}
      capped={data.capped}
      games={games}
      until={data.more && last ? listFacts(last).startsAt : null}
      apart={apart}
      trip={trip[0] ?? null}
      shareToken={trip[0] && params.t}
      area={
        area && {
          code: area.code,
          version: area.version,
          kind: area.kind,
          provinceId: area.provinceId,
          label: area.label,
          frame: area.frame,
          centre: area.centre,
        }
      }
      areaHead={areaSheet?.head}
      areaGames={areaSheet?.games}
      areaRows={areaSheet?.rows ?? false}
      areaAfter={areaSheet?.after}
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
        areaSheet ? (
          areaSheet.none
        ) : (
          <EmptyArea
            // Still: this page has no script to spare.
            figure={<Drawn pic={noGames()} />}
            key="empty"
            title={
              filters.day
                ? t('empty.titleDay', {
                    day: strip.find((d) => d.key === filters.day)?.label ?? filters.day,
                  })
                : null
            }
            // With a filter on, the area may have games all the same.
            body={tLead(filters.day || filters.sport ? 'emptyFilter' : 'empty')}
            zoomOut={{ href: href({ box: zoomedOut(view) }), label: t('empty.zoomOut') }}
            allDays={filters.day ? { href: href({ day: null }), label: t('empty.allDays') } : null}
            allSports={
              filters.sport ? { href: href({ sport: null }), label: t('empty.allSports') } : null
            }
            create={{ href: CREATE_HREF, label: t('create') }}
          />
        )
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
