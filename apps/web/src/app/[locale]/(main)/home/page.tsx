import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { matchStatusKey } from '@/components/games/GameLists'
import {
  HomeBoard,
  type BoardDay,
  type BoardGame,
  type BoardOwn,
} from '@/components/home/HomeBoard'
import { ClosingBand, LastMatchBand } from '@/components/home/HomeBands'
import { AsideLink } from '@/components/layout/AsideLink'
import { hasPlaceToTake } from '@/components/match/data'
import { MatchCard, MatchPick } from '@/components/match/MatchCard'
import { NextMatchHero, type NextMatch } from '@/components/match/NextMatchHero'
import { Shield } from '@/components/match/parts'
import type { Tone } from '@/components/match/Tag'
import { postGameHref } from '@/lib/features'
import { formatDayMonth, formatFullDate, formatTime, formatWeekday } from '@/lib/format'
import { Player } from '@/components/brand/Player'
import { SportHero } from '@/components/sport-art/SportHero'
import { Link } from '@/i18n/routing'
import { dayWord } from '@/lib/kickoff'
import { captainOf, loadTeamMatches } from '@/lib/server/games'
import { loadGamesFeed } from '@/lib/server/games-feed'
import { initialMapView, loadSportIds } from '@/lib/server/games-map'
import {
  isCancelled,
  loadHomeAgenda,
  loadLastMatch,
  loadOwnCard,
  loadVenueStatus,
  type AgendaItem,
} from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { outcomeOf } from '@/lib/last-match'
import { sportArt } from '@/lib/sport-art'
import { WEEK_DAYS, buildWeek, dayStart, weekdayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** How far ahead the next match may be. */
const AGENDA_DAYS = 30

/** Players a side needs on each pitch: the shirts in the hero. */
const SIDE_SIZE = { five_a_side: 5, seven_a_side: 7, eleven_a_side: 11, futsal: 5 } as const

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
 * The player's home (ADR 0059): what is next and what to do about it, the seven days around it,
 * the games to join on the day they pick, and the same games on a live map. The player card, funds and teams have
 * their own pages.
 */
export default async function HomePage() {
  const session = await requireSession()
  const now = new Date()
  const [
    t,
    tGames,
    tMatch,
    tSports,
    tShell,
    locale,
    agenda,
    open,
    team,
    view,
    sportIds,
    last,
    own,
  ] = await Promise.all([
    getTranslations('Home'),
    getTranslations('Games'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getLocale(),
    loadHomeAgenda(session, AGENDA_DAYS),
    loadGamesFeed(session, WEEK_DAYS),
    loadTeamMatches(session, WEEK_DAYS),
    initialMapView(session),
    loadSportIds(),
    loadLastMatch(session),
    loadOwnCard(session),
  ])
  const captain = captainOf(session)
  const next = agenda.find(isAgreed) ?? null
  const nextStatus = next ? await loadVenueStatus(next.venueId) : null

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
    const first = d.games[0]
    const name =
      i === 0
        ? tMatch(`day.${(first && dayWord(first.startsAt, now)) ?? 'today'}`)
        : i === 1
          ? tMatch('day.tomorrow')
          : date
    // Inside a sentence the day starts small, except an English weekday.
    const inside =
      i < 2 || locale === 'vi' ? name.charAt(0).toLocaleLowerCase(locale) + name.slice(1) : name
    return {
      key: d.key,
      weekday: i === 0 ? t('week.today') : t(`weekday.${weekdayKey(at)}`),
      day: Number(d.key.slice(8)),
      label: formatFullDate(at, locale),
      heading: { open: t('games.title', { day: name }), day: t('games.day', { day: inside }) },
      around: t('map.title', { day: inside }),
      name,
      own: own.map((o): BoardOwn => ({
        key: o.key,
        sport: o.kind === 'match' ? o.matchSport : o.sport,
        time: timeOf(o),
        title: titleOf(o),
        place: placeOf(o) || null,
        cancelled: isCancelled(o),
        ...stateOf(o),
      })),
      count: d.count === null ? null : d.games.filter((g) => !g.myPlace).length,
      postHref: postGameHref(d.key),
    }
  })
  const games = week.flatMap((d, i) =>
    d.games.map((g): BoardGame => ({
      id: g.id,
      day: d.key,
      sport: g.sport,
      held: g.myPlace !== null,
      open: hasPlaceToTake(g),
      time: formatTime(g.startsAt, locale),
      date: days[i]!.name,
      venue: g.venue.name || tMatch('venueTbc'),
      at: g.venue.location,
      card: <MatchCard d={g} now={now} compact />,
      pick: g.venue.location ? <MatchPick d={g} now={now} /> : null,
    })),
  )

  const hero: NextMatch | null = next && {
    startsAt: next.startsAt,
    sport: next.kind === 'match' ? next.matchSport : next.sport,
    venue: {
      name: next.venue,
      location: next.venueLocation,
      status: nextStatus,
    },
    // The card's tag is the match's own state; the viewer's answer has its own place on it.
    statusLabel: next.kind === 'match' ? tGames(matchStatusKey(next.status)) : stateOf(next).status,
    attendance: next.kind === 'match' ? next.attendance : null,
    organiserNote: next.kind === 'match' ? next.organiserNote : null,
    ...(next.kind === 'match'
      ? {
          kind: 'match',
          ownTeam: next.clubName,
          opponent: next.opponent,
          sideSize: next.pitchType && SIDE_SIZE[next.pitchType],
        }
      : {
          kind: 'game',
          title: gameTitle(next),
          hostName: next.hostName,
          taken: next.taken,
          capacity: next.capacity,
          plays: next.place === 'confirmed',
        }),
  }

  // Confirmed club matches in a row; the next one counts only if it is such a match.
  const streak = own?.reputation.showUpStreak ?? 0
  const nextMatchAt = next?.kind === 'match' && next.attendance?.mine !== 'absent' && next.startsAt
  const activeClub = session.memberships.find((m) => m.clubId === session.ctx?.clubId)
  const band = (
    <LastMatchBand
      key="band"
      last={
        last && {
          outcome: outcomeOf(last.ourScore, last.theirScore),
          score: `${last.ourScore}:${last.theirScore}`,
          teams: t('band.teams', {
            ours: last.ourName,
            theirs: last.theirName,
            date: formatDayMonth(last.startsAt, locale),
          }),
          rateHref: last.canRate ? `/games/rate/${last.matchId}` : null,
        }
      }
      streak={
        streak > 0
          ? {
              count: streak,
              line: nextMatchAt
                ? t('band.next', {
                    day: `${formatWeekday(nextMatchAt, locale)} ${formatDayMonth(nextMatchAt, locale)}`,
                    count: streak + 1,
                  })
                : t('band.keep', { count: streak + 1 }),
            }
          : null
      }
      sport={last?.sport ?? activeClub?.sport ?? null}
    />
  )

  return (
    <>
      {hero ? (
        <NextMatchHero now={now} m={hero} />
      ) : (
        <SportHero
          sport={null}
          figures={<Player sport={null} move="look" />}
          aria-label={t('nextMatch')}
        >
          <h1 className="hero-title">{t('nextMatchEmpty')}</h1>
          <p className="hero-line">{t('hero.findOne')}</p>
          <div className="hero-actions">
            <Link href="/games" className="btn btn-light">
              {tShell('actions.findGame')}
            </Link>
          </div>
        </SportHero>
      )}
      <HomeBoard
        days={days}
        games={games}
        sports={sportIds
          .filter((id) => sportArt(id).ball)
          .map((id) => ({ id, label: sportName(id) }))}
        centre={view.centre}
        band={band}
        footer={
          captain && (
            <div
              key="captain"
              className="mt-5 flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-panel bg-surface px-5 py-4"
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
      <ClosingBand />
    </>
  )
}
