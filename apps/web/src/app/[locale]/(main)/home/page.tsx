import type { ReactNode } from 'react'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { matchStatusKey } from '@/components/games/GameLists'
import { AnswerRow } from '@/components/home/AnswerRow'
import { Countdown } from '@/components/home/Countdown'
import {
  Needs,
  Week,
  type NeedRow,
  type WeekCell,
  type WeekDayView,
} from '@/components/home/HomeParts'
import { Suggested } from '@/components/home/Suggested'
import { LocationGate } from '@/components/location/LocationGate'
import { LocationLine } from '@/components/location/LocationLine'
import { hasPlaceToTake } from '@/components/match/data'
import { MatchFeature, MatchRow } from '@/components/match/MatchCard'
import { NextField, NextMatchHero, type NextMatch } from '@/components/match/NextMatchHero'
import { ClubLink } from '@/components/shell/ClubLink'
import { EmptyState } from '@/components/layout/EmptyState'
import { Link } from '@/i18n/routing'
import { agendaGroup, isCancelled } from '@/lib/agenda'
import { suitGap } from '@/lib/finder'
import {
  formatDayMonth,
  formatFullDate,
  formatTime,
  formatWeekday,
  formatWeekdayName,
} from '@/lib/format'
import { needsOf } from '@/lib/needs'
import { loadMyGames } from '@/lib/server/games'
import { loadGamesFeed } from '@/lib/server/games-feed'
import { loadSportIds } from '@/lib/server/games-map'
import { activeClubs, loadHomeAgenda, loadOwnCard, type AgendaItem } from '@/lib/server/player'
import { loadPreferences, suitLevelOf } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { loadOpenStrengths } from '@/lib/server/strengths'
import { sportArt } from '@/lib/sport-art'
import { misfit, suggest, type Candidate } from '@/lib/suggest'
import {
  WEEK_DAYS,
  WEEK_PARTS,
  buildWeek,
  dayStart,
  partOfWeek,
  vnDayKey,
  weekdayKey,
} from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** How far ahead the next match may be. */
const AGENDA_DAYS = 30
const DAY_MS = 86_400_000

/** Games drawn for the device to choose four from: enough that a nearer one can win. */
const CANDIDATES = 12

/** Players a side needs on each pitch: the shirts of the next match. */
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

/** When it starts: a club's event keeps its day at midnight and its hour apart. */
const startOf = (i: AgendaItem): Date =>
  i.kind === 'event' && i.startTime
    ? new Date(`${vnDayKey(i.startsAt)}T${i.startTime}:00+07:00`)
    : i.startsAt

/**
 * The player's own page (ADR 0062, 0080): their next game, what waits for them, their week, and games that
 * would suit them. It answers only "what about me?": facts as numbers and pictures, no sentence that
 * repeats what stands beside it.
 */
export default async function HomePage() {
  const session = await requireSession()
  const now = new Date()
  const clubs = activeClubs(session)
  const [
    t,
    tParts,
    tGames,
    tMatch,
    tSports,
    tShell,
    tDays,
    locale,
    agenda,
    mine,
    open,
    sportIds,
    own,
    prefs,
    openStrengths,
  ] = await Promise.all([
    getTranslations('Home'),
    getTranslations('GameParts'),
    getTranslations('Games'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getTranslations('Calendar.weekdays'),
    getLocale(),
    loadHomeAgenda(session, AGENDA_DAYS),
    loadMyGames(session),
    loadGamesFeed(session, WEEK_DAYS),
    loadSportIds(),
    loadOwnCard(session),
    loadPreferences(session),
    loadOpenStrengths(session),
  ])
  const next = agenda.find(isAgreed) ?? null

  const sportName = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id
  const gameTitle = (g: { note: string | null; format: OwnGame['format']; hostName: string }) =>
    g.note ?? tMatch(`titles.${g.format}`, { host: g.hostName })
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
  const sportOf = (i: AgendaItem) => (i.kind === 'match' ? i.matchSport : i.sport)
  /** "Saturday 02/01", as beside every hour. */
  const dateOf = (d: Date) => `${formatWeekdayName(d, locale)} ${formatDayMonth(d, locale)}`
  const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ')

  /** What the player's own item is waiting for, or how it stands. */
  const statusOf = (i: AgendaItem): string => {
    if (isCancelled(i)) return tMatch('status.cancelled')
    if (i.kind === 'event')
      return i.myRsvp
        ? tGames(`rsvp.${i.myRsvp}` as `rsvp.${keyof Messages['Games']['rsvp']}`)
        : i.rsvpOpen
          ? tGames('rsvp.none')
          : ''
    if (i.kind === 'game') {
      if (i.place === null) return t('week.organising')
      if (i.place === 'confirmed') return tMatch('status.joined')
      if (i.place === 'offered') return tMatch('status.offered')
      return tMatch(i.place === 'requested' ? 'status.requested' : 'status.waitlisted')
    }
    if (i.needsAttendance) return t('week.unanswered')
    if (i.attendance?.mine === 'absent') return t('next.absent')
    return tGames(matchStatusKey(i.status))
  }

  // ---- the next game --------------------------------------------------------------------------

  const hero: NextMatch | null = next && {
    startsAt: next.startsAt,
    sport: sportOf(next),
    venue: { name: next.venue, location: next.venueLocation },
    attendance: next.kind === 'match' ? next.attendance : null,
    organiserNote: next.kind === 'match' ? next.organiserNote : null,
    ...(next.kind === 'match'
      ? {
          kind: 'match',
          opponent: next.opponent,
          sideSize: next.pitchType && SIDE_SIZE[next.pitchType],
        }
      : {
          kind: 'game',
          title: gameTitle(next),
          taken: next.taken,
          capacity: next.capacity,
          plays: next.place === 'confirmed',
        }),
  }

  // ---- what waits for the player -------------------------------------------------------------

  const needs = needsOf({
    agenda,
    mine,
    // Only with a card of their own can somebody choose for others.
    rate: own ? openStrengths.filter((s) => !s.started) : [],
    // The next game asks for an answer only where there is one to give.
    hero: next?.kind === 'match' ? next.key : null,
    now,
  }).map((n): NeedRow => {
    const link = (href: string, label: string, about: string) => (
      <Link href={href} className="btn btn-secondary btn-small">
        {label}
        <span className="sr-only">: {about}</span>
      </Link>
    )
    const row = (sport: string, start: Date, time = formatTime(start, locale)) => ({
      key: n.key,
      kind: n.kind,
      sport,
      sportName: sportName(sport),
      time,
      date: dateOf(start),
    })
    if (n.kind === 'rate') {
      const start = new Date(n.played.startsAt)
      return {
        ...row(n.played.sport, start),
        place: '',
        note: t('needs.rateTitle'),
        action: link(
          `/games/strengths/${n.played.source}/${n.played.id}`,
          t('needs.rate'),
          dateOf(start),
        ),
      }
    }
    if ('mine' in n) {
      const { game, myPlace, pendingRequests } = n.mine
      const start = new Date(game.startsAt)
      const title = gameTitle({
        note: game.note?.trim() || null,
        format: game.format,
        hostName: game.club?.name ?? game.organiserName,
      })
      const about = joined(title, `${dateOf(start)} ${formatTime(start, locale)}`)
      const until = myPlace?.offerExpiresAt && new Date(myPlace.offerExpiresAt)
      return n.kind === 'offer'
        ? {
            ...row(game.sport, start),
            place: game.venue.name,
            note: until
              ? tParts('heldUntil', {
                  time:
                    vnDayKey(until) === vnDayKey(now)
                      ? formatTime(until, locale)
                      : `${formatTime(until, locale)} ${formatWeekday(until, locale)} ${formatDayMonth(until, locale)}`,
                })
              : title,
            action: <AnswerRow kind="place" gameId={game.id} title={about} />,
          }
        : {
            ...row(game.sport, start),
            place: game.venue.name,
            note: t('needs.requests', { count: pendingRequests }),
            action: link(`/games/${game.id}`, t('needs.review'), about),
          }
    }
    const { item } = n
    const title =
      item.kind === 'match' && item.opponent
        ? t('hero.against', { opponent: item.opponent })
        : titleOf(item)
    return {
      ...row(sportOf(item), item.startsAt, timeOf(item)),
      place: placeOf(item) ?? tGames('schedule.row.noVenue'),
      note: title,
      action:
        item.kind === 'match' && item.attendance ? (
          <AnswerRow
            kind="match"
            clubId={item.attendance.clubId}
            matchId={item.attendance.matchId}
            title={title}
          />
        ) : (
          <ClubLink
            clubId={item.clubId ?? ''}
            activeClubId={session.ctx?.clubId ?? null}
            href={item.href}
            className="btn btn-secondary btn-small"
          >
            {t('needs.answer')}
            <span className="sr-only">: {title}</span>
          </ClubLink>
        ),
    }
  })

  // ---- the week ------------------------------------------------------------------------------

  const partNames = WEEK_PARTS.map((p) => t(`week.${p}`))
  const partNow = WEEK_PARTS.indexOf(partOfWeek(now))
  // What was declined is no game of theirs; a cancelled one shows only where nothing else is on.
  const theirs = agenda.filter((i) => agendaGroup(i) !== 'away')
  const days = buildWeek(now, theirs).map((d, day): WeekDayView => {
    const at = dayStart(d.key)
    const date = formatFullDate(at, locale)
    return {
      key: d.key,
      name: formatWeekdayName(at, locale),
      short: tDays(weekdayKey(at)),
      today: day === 0,
      day: Number(d.key.slice(8)),
      cells: WEEK_PARTS.map((part, i): WeekCell => {
        const all = d.own
          .filter((x) => partOfWeek(startOf(x)) === part)
          .sort((a, b) => startOf(a).getTime() - startOf(b).getTime())
        const live = all.filter((x) => !isCancelled(x))
        const items = live.length > 0 ? live : all
        const first = items[0]
        if (!first) {
          const over = day === 0 && i < partNow
          const when = `${date}, ${partNames[i]!.toLocaleLowerCase()}`
          return {
            game: null,
            tone: 'plain',
            say: over ? '' : t('week.find', { when }),
            href: over ? null : `/games?day=${d.key}`,
            clubId: null,
          }
        }
        const several = items.length > 1
        const waits = items.some((x) => agendaGroup(x) === 'answer')
        return {
          game: {
            sport: sportOf(first),
            time: timeOf(first) || t('week.allDay'),
            place: placeOf(first),
            count: several ? tParts('several', { count: items.length }) : undefined,
            cancelled: isCancelled(first),
          },
          tone: waits ? 'waiting' : isCancelled(first) ? 'past' : 'plain',
          say: `${date}: ${items
            .map((x) =>
              joined(
                timeOf(x),
                sportName(sportOf(x)),
                titleOf(x),
                placeOf(x),
                statusOf(x),
                agendaGroup(x) === 'answer' ? tParts('waiting') : null,
              ),
            )
            .join('; ')}`,
          href: several ? `/games/mine?d=${d.key}` : first.href,
          clubId: first.kind === 'event' && !several ? first.clubId : null,
        }
      }),
    }
  })

  const sports = [
    ...new Set([
      ...clubs.map((c) => c.sport),
      ...mine.map((m) => m.game.sport),
      // What they said they play (ADR 0064).
      ...(prefs?.sports ?? []),
    ]),
  ].filter((s) => s !== 'other')
  const activeClub = session.memberships.find((m) => m.clubId === session.ctx?.clubId)
  const ownSport = activeClub?.sport ?? sports[0] ?? null

  // ---- games that would suit them ------------------------------------------------------------

  const candidates = open.cards
    .filter((d) => d.myPlace !== null || hasPlaceToTake(d))
    .map((d) => ({
      d,
      id: d.id,
      sport: d.sport,
      // Their earned level first; else the level they said they look for.
      levelGap: d.levelGap ?? suitGap(d, suitLevelOf(prefs)),
      at: d.venue.location,
      inDays: (d.startsAt.getTime() - now.getTime()) / DAY_MS,
      held: d.myPlace !== null,
    }))
  // Where the player is stays on the device, so the first cut is by everything else, and in each
  // sport when none is known.
  const cut = [...candidates].sort((a, b) => misfit(a, sports, null) - misfit(b, sports, null))
  const drawn = sports.length
    ? cut.filter((c) => !c.held).slice(0, CANDIDATES)
    : [...new Set(cut.map((c) => c.sport))].flatMap((s) =>
        cut.filter((c) => !c.held && c.sport === s).slice(0, 3),
      )
  const games = [...drawn, ...candidates.filter((c) => c.held)].map(
    ({ d, ...c }): Candidate & { card: ReactNode; row: ReactNode } => ({
      ...c,
      card: <MatchFeature d={d} now={now} />,
      row: <MatchRow d={d} now={now} />,
    }),
  )
  const anything = suggest(games, { sports, from: null, kept: [] }).length > 0
  const free = candidates.filter((c) => !c.held).length

  return (
    <div className="home">
      <div className="home-top" data-waits={needs.length || undefined}>
        {hero ? (
          <NextMatchHero
            m={hero}
            figure={prefs?.figure}
            until={<Countdown to={hero.startsAt.toISOString()} now={now.toISOString()} />}
          />
        ) : (
          <section aria-label={t('nextMatch')} data-none>
            <NextField
              figure={<OwnFigure sport={ownSport} name={session.name} figure={prefs?.figure} />}
            >
              <div className="next-words">
                <h1>{t('next.none')}</h1>
                <div className="next-actions">
                  <Link href="/games" className="btn btn-primary">
                    {tShell('actions.findGame')}
                  </Link>
                </div>
              </div>
            </NextField>
          </section>
        )}
        <Needs title={t('needs.title')} waiting={tParts('waiting')} rows={needs} />
      </div>
      <Week
        title={t('week.title')}
        parts={partNames}
        days={days}
        activeClubId={session.ctx?.clubId ?? null}
      />
      <section aria-labelledby="suggested" className="home-games" data-suggested>
        <h2 id="suggested">{t('suggested.title')}</h2>
        <Suggested
          games={games}
          sports={sports}
          pick={
            sports.length > 0
              ? null
              : sportIds
                  .filter((id) => sportArt(id).ball)
                  .map((id) => ({ id, label: sportName(id) }))
          }
          empty={
            <EmptyState size="small" heading="h3" state="games" title={t('suggested.none')}>
              <Link href="/games/new" className="state-btn">
                {tShell('actions.createGame')}
              </Link>
            </EmptyState>
          }
          all={
            <Link href="/games" className="home-link">
              {/* A list cut short has no honest total. */}
              {open.complete ? t('suggested.all', { count: free }) : t('suggested.allOpen')}
            </Link>
          }
        />
        <div className="home-foot">
          {anything && <LocationLine />}
          {/* Never a redirect: one quiet link for somebody who skipped or never saw the questions. */}
          {(prefs || session.memberships.length === 0) && (
            <Link
              href="/welcome?step=sports"
              className="home-link"
              data-welcome={prefs ? 'change' : 'invite'}
            >
              {t(prefs ? 'suggested.change' : 'suggested.choose')}
            </Link>
          )}
        </div>
      </section>
      <LocationGate />
    </div>
  )
}
