import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { matchStatusKey } from '@/components/games/GameLists'
import {
  HomeBoard,
  type BoardDay,
  type BoardGame,
  type BoardOwn,
} from '@/components/home/HomeBoard'
import { AsideLink } from '@/components/layout/AsideLink'
import { EmptyState } from '@/components/layout/page'
import { compactUnits } from '@/components/match/CompactVnd'
import { MatchCard } from '@/components/match/MatchCard'
import { NextMatchCard, type NextMatch } from '@/components/match/NextMatchCard'
import { Shield } from '@/components/match/parts'
import type { Tone } from '@/components/match/Tag'
import { postGameHref } from '@/lib/features'
import { formatDayMonth, formatFullDate, formatTime, formatWeekday, givenName } from '@/lib/format'
import { formatVndCompact } from '@/lib/money'
import { captainOf, loadJoinableGames, loadTeamMatches } from '@/lib/server/games'
import { isCancelled, loadHomeAgenda, loadVenueStatus, type AgendaItem } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { WEEK_DAYS, buildWeek, dayStart } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** How far ahead the next match and the tiles under it look. */
const AGENDA_DAYS = 30
/** The price filter's ceiling, integer VND a player. */
const PRICE_CAP = 80_000

type OwnMatch = Extract<AgendaItem, { kind: 'match' }> & { opponent: string; clubName: string }
type OwnGame = Extract<AgendaItem, { kind: 'game' }>

/**
 * A match the viewer will play: agreed with an opponent (deposits are hidden, so waiting for one
 * reads as agreed), or a game where they hold a place or that they organise.
 */
function isAgreed(i: AgendaItem): i is OwnMatch | OwnGame {
  if (isCancelled(i)) return false
  if (i.kind === 'match')
    return i.opponent !== null && (i.status === 'confirmed' || i.status === 'pending_deposit')
  return i.kind === 'game' && (i.place === 'confirmed' || i.place === null)
}

/**
 * The player's home (ADR 0051, Home v5): what is next and what to do about it, the seven days
 * around it, and the games to join on the day they pick. The player card, funds and teams have
 * their own pages.
 */
export default async function HomePage() {
  const session = await requireSession()
  const now = new Date()
  const [t, tGames, tMatch, tSports, tShell, locale, units, agenda, open, team] = await Promise.all(
    [
      getTranslations('Home'),
      getTranslations('Games'),
      getTranslations('Match'),
      getTranslations('Sports'),
      getTranslations('Shell'),
      getLocale(),
      compactUnits(),
      loadHomeAgenda(session, AGENDA_DAYS),
      loadJoinableGames(session, WEEK_DAYS),
      loadTeamMatches(session, WEEK_DAYS),
    ],
  )
  const captain = captainOf(session)
  const next = agenda.find(isAgreed) ?? null
  const nextStatus = next ? await loadVenueStatus(next.venueId) : null
  const later = agenda.filter((i) => i.key !== next?.key && !isCancelled(i)).slice(0, 2)

  const sportName = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id
  const gameTitle = (g: OwnGame) => g.note ?? tMatch(`titles.${g.format}`, { host: g.hostName })
  const titleOf = (i: AgendaItem) =>
    i.kind === 'event'
      ? i.title
      : i.kind === 'game'
        ? gameTitle(i)
        : i.opponent
          ? t('next.versus', { home: i.clubName ?? '', away: i.opponent })
          : tGames('awaitingOpponent')
  const placeOf = (i: AgendaItem) => (i.kind === 'event' ? i.location : i.venue)
  const timeOf = (i: AgendaItem) =>
    i.kind === 'event' ? (i.startTime ?? '') : formatTime(i.startsAt, locale)

  const stateOf = (i: AgendaItem): { status: string; tone: Tone } => {
    if (isCancelled(i)) return { status: tMatch('status.cancelled'), tone: 'bad' }
    if (i.kind === 'event')
      return i.myRsvp
        ? {
            status: tGames(`rsvp.${i.myRsvp}` as `rsvp.${keyof Messages['Games']['rsvp']}`),
            tone: i.myRsvp === 'yes' ? 'ok' : 'mute',
          }
        : { status: i.rsvpOpen ? tGames('rsvp.none') : '', tone: 'warn' }
    if (i.kind === 'game') {
      if (i.place === null) return { status: t('week.organising'), tone: 'ok' }
      if (i.place === 'confirmed') return { status: tMatch('status.joined'), tone: 'ok' }
      if (i.place === 'offered') return { status: tMatch('status.offered'), tone: 'warn' }
      return {
        status: tMatch(i.place === 'requested' ? 'status.requested' : 'status.waitlisted'),
        tone: 'mute',
      }
    }
    if (i.needsAttendance) return { status: t('week.unanswered'), tone: 'warn' }
    if (i.attendance?.mine === 'absent') return { status: t('next.absent'), tone: 'mute' }
    return { status: tGames(matchStatusKey(i.status)), tone: isAgreed(i) ? 'ok' : 'mute' }
  }

  const week = buildWeek({ now, own: agenda, games: open.cards, complete: open.complete })
  const days = week.map((d, i): BoardDay => {
    const at = dayStart(d.key)
    const date = `${formatWeekday(at, locale)} ${formatDayMonth(at, locale)}`
    // The day opens with what is on; a cancelled item leads only when it is alone.
    const own = [...d.own].sort((a, b) => Number(isCancelled(a)) - Number(isCancelled(b)))
    const earliest = d.games[0]
    return {
      key: d.key,
      weekday: i === 0 ? t('week.today') : formatWeekday(at, locale),
      day: Number(d.key.slice(8)),
      label: formatFullDate(at, locale),
      heading: i === 0 ? tMatch('day.today') : i === 1 ? tMatch('day.tomorrow') : date,
      own: own.map((o): BoardOwn => ({
        key: o.key,
        time: timeOf(o),
        title: [titleOf(o), placeOf(o)].filter(Boolean).join(' · '),
        cancelled: isCancelled(o),
        ...stateOf(o),
      })),
      count: d.count,
      earliest: earliest ? formatTime(earliest.startsAt, locale) : null,
      postHref: postGameHref(d.key),
    }
  })
  const games = week.flatMap((d) =>
    d.games.map((g): BoardGame => ({
      id: g.id,
      day: d.key,
      sport: g.sport,
      format: g.format,
      price: g.terms.kind === 'game' ? g.terms.pricePerPerson : 0,
      fits: g.fits === true,
      card: <MatchCard d={g} now={now} compact />,
    })),
  )
  const distinct = (xs: string[]) => [...new Set(xs)]
  const under = games.filter((g) => g.price < PRICE_CAP).length

  const hero: NextMatch | null = next && {
    startsAt: next.startsAt,
    sport: next.kind === 'match' ? next.matchSport : next.sport,
    pitchType: next.kind === 'match' ? next.pitchType : null,
    format: next.kind === 'match' ? 'team_match' : next.format,
    venue: {
      name: next.venue,
      address: next.venueAddress,
      district: next.venueDistrict,
      location: next.venueLocation,
      status: nextStatus,
    },
    // The card's tag is the match's own state; the viewer's answer has its own place on it.
    statusLabel: next.kind === 'match' ? tGames(matchStatusKey(next.status)) : stateOf(next).status,
    attendance: next.kind === 'match' ? next.attendance : null,
    organiserNote: next.kind === 'match' ? next.organiserNote : null,
    ...(next.kind === 'match'
      ? { kind: 'match', ownTeam: next.clubName, opponent: next.opponent }
      : {
          kind: 'game',
          title: gameTitle(next),
          hostName: next.hostName,
          taken: next.taken,
          capacity: next.capacity,
        }),
  }

  return (
    <div className="space-y-4 lg:space-y-5">
      <h1 className="font-heading text-2xl font-extrabold uppercase leading-tight lg:text-[2.125rem]">
        {t('title', { name: givenName(session.name) })}
      </h1>
      <HomeBoard
        days={days}
        games={games}
        sports={distinct(games.map((g) => g.sport)).map((id) => ({ id, label: sportName(id) }))}
        formats={distinct(games.map((g) => g.format)).map((id) => ({
          id,
          label: tMatch(`formats.${id}` as `formats.${keyof Messages['Match']['formats']}`),
        }))}
        priceCap={
          under > 0 && under < games.length
            ? {
                amount: PRICE_CAP,
                label: t('games.under', { amount: formatVndCompact(PRICE_CAP, units) }),
              }
            : null
        }
        hasLevel={open.hasLevel}
        hero={
          <section aria-labelledby="next-match">
            <h2
              id="next-match"
              className="caps mb-3 text-sm leading-6 tracking-[0.12em] text-muted-foreground max-lg:sr-only"
            >
              {t('nextMatch')}
            </h2>
            {hero ? (
              <NextMatchCard now={now} m={hero} />
            ) : (
              <EmptyState
                title={t('nextMatchEmpty')}
                action={{ href: '/games', label: tShell('actions.findGame') }}
              />
            )}
            {later.length > 0 && (
              <ul className="mt-2 hidden gap-2 sm:grid-cols-2 lg:grid" data-later>
                {later.map((i) => (
                  <li
                    key={i.key}
                    className="flex min-w-0 items-center gap-3 bg-surface px-3.5 py-3"
                  >
                    <span className="numerals shrink-0 text-[1.375rem]">{timeOf(i)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{titleOf(i)}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[
                          `${formatWeekday(i.startsAt, locale)} ${formatDayMonth(i.startsAt, locale)}`,
                          placeOf(i),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        }
        footer={
          captain && (
            <div
              className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 bg-surface px-4 py-3.5"
              data-captain
            >
              <Shield name={captain.name} className="w-9 text-sm" />
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-words font-semibold">
                  {t('captain.title', { team: captain.name })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {team.complete
                    ? t('captain.count', { count: team.cards.length })
                    : t('captain.many', { count: team.cards.length })}
                </p>
              </div>
              <AsideLink href="/games?for=team">{t('captain.link')}</AsideLink>
            </div>
          )
        }
      />
    </div>
  )
}
