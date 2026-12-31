import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { levelName } from '@/components/match/card-text'
import { Court } from '@/components/brand/Court'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { matchStatusKey } from '@/components/games/GameLists'
import { isCancelled } from '@/lib/agenda'
import { AnswerRow } from '@/components/home/AnswerRow'
import { Countdown } from '@/components/home/Countdown'
import { Me, Needs, Week, type NeedRow, type WeekDayView } from '@/components/home/HomeParts'
import { Suggested } from '@/components/home/Suggested'
import { Stage } from '@/components/layout/parts'
import { LocationGate } from '@/components/location/LocationGate'
import { LocationLine } from '@/components/location/LocationLine'
import { hasPlaceToTake } from '@/components/match/data'
import { MatchCourtCard } from '@/components/match/MatchCard'
import { NextMatchHero, type NextMatch } from '@/components/match/NextMatchHero'
import { Shield } from '@/components/match/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { Link } from '@/i18n/routing'
import { suitGap } from '@/lib/finder'
import { formatDayMonth, formatFullDate, formatTime, formatWeekday, givenName } from '@/lib/format'
import { outcomeOf } from '@/lib/last-match'
import { needsOf } from '@/lib/needs'
import { captainOf, loadMyGames, loadTeamMatches } from '@/lib/server/games'
import { loadGamesFeed } from '@/lib/server/games-feed'
import { loadSportIds } from '@/lib/server/games-map'
import {
  activeClubs,
  loadHomeAgenda,
  loadLastMatch,
  loadOwnCard,
  loadVenueStatus,
  type AgendaItem,
} from '@/lib/server/player'
import { loadOpenStrengths } from '@/lib/server/strengths'
import { loadPreferences, suitLevelOf } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { sportArt } from '@/lib/sport-art'
import { whenPhrase } from '@/lib/when'
import { misfit, suggest, type Candidate } from '@/lib/suggest'
import { WEEK_DAYS, buildWeek, dayStart, weekdayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** How far ahead the next match may be. */
const AGENDA_DAYS = 30
const DAY_MS = 86_400_000

/** Cards drawn for the device to choose three from: enough that a nearer one can win. */
const CANDIDATES = 12

/** Teams listed beside the week; the rest are on their own page. */
const TEAMS = 4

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
 * The player's own page (ADR 0062): their next match, what waits for them, their week, themselves
 * and their teams, then at most three games that would suit them. It answers only "what about
 * me?": finding games is the Games page, and nothing here explains the app.
 */
export default async function HomePage() {
  const session = await requireSession()
  const now = new Date()
  const clubs = activeClubs(session)
  const captain = captainOf(session)
  const [
    t,
    tLead,
    tGames,
    tMatch,
    tSports,
    tShell,
    tCard,
    tDays,
    locale,
    agenda,
    mine,
    open,
    teamPosts,
    sportIds,
    last,
    own,
    prefs,
    openStrengths,
  ] = await Promise.all([
    getTranslations('Home'),
    getTranslations('Lead.home'),
    getTranslations('Games'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getTranslations('PlayerCard'),
    getTranslations('Calendar.weekdays'),
    getLocale(),
    loadHomeAgenda(session, AGENDA_DAYS),
    loadMyGames(session),
    loadGamesFeed(session, WEEK_DAYS),
    loadTeamMatches(session, WEEK_DAYS),
    loadSportIds(),
    loadLastMatch(session),
    loadOwnCard(session),
    loadPreferences(session),
    loadOpenStrengths(session),
  ])
  const next = agenda.find(isAgreed) ?? null
  const nextStatus = next ? await loadVenueStatus(next.venueId) : null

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
  const dateOf = (d: Date) => `${formatWeekday(d, locale)} ${formatDayMonth(d, locale)}`
  const shortDay = (d: Date) => `${tDays(weekdayKey(d))} ${formatDayMonth(d, locale)}`
  const whenOf = (i: AgendaItem) => [dateOf(i.startsAt), timeOf(i)].filter(Boolean).join(' ')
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

  // ---- the next match ------------------------------------------------------------------------

  const name = givenName(session.name)
  const hero: NextMatch | null = next && {
    startsAt: next.startsAt,
    sport: sportOf(next),
    venue: { name: next.venue, location: next.venueLocation, status: nextStatus },
    // The card's tag is the match's own state; the viewer's answer has its own place on it.
    statusLabel: next.kind === 'match' ? tGames(matchStatusKey(next.status)) : statusOf(next),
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
          hosts: next.place === null,
        }),
  }

  // ---- what waits for the player -------------------------------------------------------------

  const needs = needsOf({
    agenda,
    mine,
    // Only with a card of their own can somebody choose for others.
    rate: own ? openStrengths.filter((s) => !s.started) : [],
    // The hero asks for an answer only where there is one to give.
    hero: next?.kind === 'match' ? next.key : null,
    now,
  }).map((n): NeedRow => {
    const link = (href: string, label: string, about: string) => (
      <Link href={href} className="btn btn-secondary btn-small">
        {label}
        <span className="sr-only">: {about}</span>
      </Link>
    )
    if (n.kind === 'rate')
      return {
        key: n.key,
        kind: n.kind,
        day: shortDay(new Date(n.played.startsAt)),
        over: true,
        sport: n.played.sport,
        sportName: sportName(n.played.sport),
        time: formatTime(new Date(n.played.startsAt), locale),
        title: t('needs.rateTitle'),
        about: sportName(n.played.sport),
        place: '',
        action: link(
          `/games/strengths/${n.played.source}/${n.played.id}`,
          t('needs.rate'),
          dateOf(new Date(n.played.startsAt)),
        ),
      }
    if ('mine' in n) {
      const { game, myPlace, pendingRequests } = n.mine
      const title = gameTitle({
        note: game.note?.trim() || null,
        format: game.format,
        hostName: game.club?.name ?? game.organiserName,
      })
      const start = new Date(game.startsAt)
      const when = joined(title, `${dateOf(start)} ${formatTime(start, locale)}`)
      const until = myPlace?.offerExpiresAt && new Date(myPlace.offerExpiresAt)
      const row = {
        key: n.key,
        kind: n.kind,
        day: shortDay(start),
        sport: game.sport,
        sportName: sportName(game.sport),
        time: formatTime(start, locale),
        about: title,
        place: game.venue.name,
      }
      return n.kind === 'offer'
        ? {
            ...row,
            title: until
              ? t('needs.offerUntil', { time: `${formatTime(until, locale)} ${dateOf(until)}` })
              : t('needs.offer'),
            action: link(`/games/${game.id}`, t('needs.confirm'), when),
          }
        : {
            ...row,
            title: t('needs.requests', { count: pendingRequests }),
            action: link(`/games/${game.id}`, t('needs.review'), when),
          }
    }
    const { item } = n
    const title = item.kind === 'match' && item.opponent ? item.opponent : titleOf(item)
    return {
      key: n.key,
      kind: n.kind,
      day: shortDay(item.startsAt),
      sport: sportOf(item),
      sportName: sportName(sportOf(item)),
      time: timeOf(item),
      title: t(item.kind === 'match' ? 'needs.match' : 'needs.event', { title }),
      about:
        item.kind === 'event'
          ? tGames(`schedule.row.event.${item.eventType}`, { club: item.clubName ?? '' })
          : tGames('schedule.row.match'),
      place: placeOf(item) ?? tGames('schedule.row.noVenue'),
      action:
        item.kind === 'match' && item.attendance ? (
          <AnswerRow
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

  const days = buildWeek(now, agenda).map((d, i): WeekDayView => {
    const at = dayStart(d.key)
    // The day opens with what is on; a cancelled item leads only when it is alone.
    const items = [...d.own].sort((a, b) => Number(isCancelled(a)) - Number(isCancelled(b)))
    const first = items[0]
    const several = items.length > 1
    const date = formatFullDate(at, locale)
    return {
      key: d.key,
      weekday: formatWeekday(at, locale),
      today: i === 0,
      day: Number(d.key.slice(8)),
      say: first
        ? `${date}: ${items.map((x) => joined(timeOf(x), titleOf(x), placeOf(x), statusOf(x))).join('; ')}`
        : t('week.freeDay', { date }),
      on: !first
        ? null
        : several
          ? t('week.several', { count: items.length })
          : timeOf(first) || t('week.allDay'),
      place: first && !several ? placeOf(first) : null,
      cancelled: first ? isCancelled(first) : false,
      href: !first ? `/games?day=${d.key}` : several ? '/games/mine' : first.href,
      clubId: first?.kind === 'event' && !several ? first.clubId : null,
    }
  })

  // One that was called off leaves its day free.
  const busy = days.filter((d) => d.on !== null && !d.cancelled).length
  const weekSay =
    busy === 0
      ? tLead('weekFree')
      : busy === days.length
        ? tLead('weekFull')
        : tLead('week', { count: busy })

  // ---- the player ----------------------------------------------------------------------------

  // Confirmed club matches in a row; the next one counts only if it is such a match.
  const streak = own?.reputation.showUpStreak ?? 0
  const nextMatchAt = next?.kind === 'match' && next.attendance?.mine !== 'absent' && next.startsAt
  const activeClub = session.memberships.find((m) => m.clubId === session.ctx?.clubId)
  const level = own?.level && !own.level.provisional ? own.level.band : null
  const sports = [
    ...new Set([
      ...clubs.map((c) => c.sport),
      ...mine.map((m) => m.game.sport),
      // What they said they play (ADR 0064).
      ...(prefs?.sports ?? []),
    ]),
  ].filter((s) => s !== 'other')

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
    ({ d, ...c }): Candidate & { card: React.ReactNode } => ({
      ...c,
      card: <MatchCourtCard d={d} now={now} />,
    }),
  )
  const anything = suggest(games, { sports, from: null, kept: [] }).length > 0

  // One thing at a time on the sun: the next match while it waits, else the first of the others.
  const heroWaits = hero?.attendance?.mine === 'pending' && hero.attendance.open

  return (
    <>
      {hero ? (
        <NextMatchHero
          now={now}
          m={hero}
          figure={prefs?.figure}
          until={<Countdown to={hero.startsAt.toISOString()} now={now.toISOString()} />}
          lead={tLead('lead', { name, when: whenPhrase(hero.startsAt, locale, now) })}
        />
      ) : (
        <div className="stage-group bleed" data-hello>
          <Stage
            sport={ownSport}
            picture={
              <>
                <Court sport={ownSport} />
                <div className="stage-figure">
                  <OwnFigure sport={ownSport} name={session.name} figure={prefs?.figure} />
                </div>
              </>
            }
            title={t('greeting', { name })}
          />
          <div className="panel next-match">
            <p className="next-words lead">{tLead('empty')}</p>
            <div className="next-actions">
              <Link href="/games" className="btn btn-primary">
                {tShell('actions.findGame')}
              </Link>
            </div>
          </div>
        </div>
      )}
      <div className="panels home">
        <Needs
          title={t('needs.title')}
          text={tLead(needs.some((n) => !n.over) ? 'needs' : 'needsRate')}
          rows={needs}
          calm={heroWaits}
        />
        <Week
          title={t('week.title')}
          text={weekSay}
          days={days}
          activeClubId={session.ctx?.clubId ?? null}
        />
        <Me
          name={session.name}
          hasCard={own !== null}
          line={joined(
            ...(own?.profile.positions ?? []).map((p) => tCard(`positions.${p}`)),
            level === null
              ? null
              : tCard('level.band', { band: levelName(level, tMatch).toLocaleLowerCase() }),
          )}
          last={
            last && {
              outcome: outcomeOf(last.ourScore, last.theirScore),
              score: `${last.ourScore}:${last.theirScore}`,
              teams: tLead('last', {
                ours: last.ourName,
                theirs: last.theirName,
                date: formatDayMonth(last.startsAt, locale),
              }),
            }
          }
          streak={
            streak > 0
              ? {
                  count: streak,
                  line: nextMatchAt
                    ? tLead('streakNext', {
                        when: whenPhrase(nextMatchAt, locale, now),
                        count: streak + 1,
                      })
                    : tLead('streakKeep', { count: streak + 1 }),
                }
              : null
          }
        >
          {clubs.length > 0 && (
            <section aria-labelledby="teams" className="panel" data-teams>
              <h2 id="teams" className="panel-title">
                {t('teams.title')}
              </h2>
              <p className="panel-say">{tLead('teams')}</p>
              <ul className="home-teams">
                {clubs.slice(0, TEAMS).map(({ ctx, clubName }) => {
                  const match = agenda.find(
                    (i): i is Extract<AgendaItem, { kind: 'match' }> =>
                      i.kind === 'match' && i.clubId === ctx.clubId && !isCancelled(i),
                  )
                  return (
                    <li key={ctx.clubId}>
                      <ClubLink
                        clubId={ctx.clubId}
                        activeClubId={session.ctx?.clubId ?? null}
                        href="/dashboard"
                        className="home-team"
                      >
                        <Shield name={clubName} className="w-9 text-sm" />
                        <span className="needs-words">
                          <b>{clubName}</b>
                          <small>
                            {match
                              ? joined(
                                  whenOf(match),
                                  match.opponent
                                    ? t('teams.against', { opponent: match.opponent })
                                    : tGames('awaitingOpponent'),
                                )
                              : t('teams.noMatch')}
                          </small>
                        </span>
                      </ClubLink>
                      {captain?.clubId === ctx.clubId && teamPosts.cards.length > 0 && (
                        <Link href="/games?for=team" className="home-captain" data-captain>
                          {teamPosts.complete
                            ? t('teams.posts', { count: teamPosts.cards.length })
                            : t('teams.manyPosts', { count: teamPosts.cards.length })}
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
              {clubs.length > TEAMS && (
                <Link href="/teams" className="btn btn-secondary btn-small mt-3">
                  {t('teams.all', { count: clubs.length })}
                </Link>
              )}
            </section>
          )}
        </Me>
        <section aria-labelledby="suggested" className="home-more" data-suggested>
          <div className="ground-head">
            <h2 id="suggested" className="panels-title">
              {t('suggested.title')}
            </h2>
            <Link href="/games" className="btn btn-secondary btn-small">
              {t('suggested.all')}
            </Link>
            {anything && <p className="lead">{tLead('suggested')}</p>}
          </div>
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
          />
          {anything && <LocationLine />}
          {/* Never a redirect: one quiet line for somebody who skipped or never saw the questions. */}
          {(prefs || session.memberships.length === 0) && (
            <p className="home-ask" data-welcome={prefs ? 'change' : 'invite'}>
              {!prefs && <span>{t('suggested.invite')}</span>}
              <Link href="/welcome?step=sports">
                {t(prefs ? 'suggested.change' : 'suggested.inviteCta')}
              </Link>
            </p>
          )}
        </section>
      </div>
      <LocationGate />
    </>
  )
}
