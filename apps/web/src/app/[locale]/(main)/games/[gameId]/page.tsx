import type { GamePlaceView, GameView } from '@scm/contract'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import { SolidIcon } from '@/components/icons/SolidIcon'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { CourtThing } from '@/components/art/CourtThing'
import { figureOf } from '@/components/art/figures'
import { seedOf } from '@/components/art/pick'
import type { Moment } from '@/components/brand/moves'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { Player } from '@/components/brand/Player'
import {
  ConfirmButton,
  GameControls,
  JoinButton,
  LeaveButton,
  PlaceButtons,
  ShareLink,
} from '@/components/games/GameButtons'
import { PlaceTicket, type TicketBadge } from '@/components/games/GameTicket'
import { PaymentQr } from '@/components/games/PaymentQr'
import { VenueMap } from '@/components/games/VenueMap'
import { labelClass, Section } from '@/components/layout/page'
import { StatRow } from '@/components/layout/parts'
import { fromGame } from '@/components/match/data'
import { Distance } from '@/components/match/Distance'
import { initialOf, levelOf, levelPhrase } from '@/components/match/card-text'
import { LevelMark } from '@/components/match/LevelMark'
import { ShirtLine } from '@/components/match/Shirts'
import { Tag, type Tone } from '@/components/match/Tag'
import { CourtLineUp } from '@/components/sport-art/CourtLineUp'
import { sportStyle } from '@/components/sport-art/SportArt'
import { SportHero } from '@/components/sport-art/SportHero'
import { Link } from '@/i18n/routing'
import {
  formatDateTime,
  formatDayMonth,
  formatTime,
  formatVnd,
  formatWeekday,
  givenName,
} from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { directionsUrl } from '@/lib/week'
import { AREAS } from '@/lib/cities'
import { gamesQuery, parseChoices } from '@/lib/finder'
import { finderDays } from '@/lib/finder-days'
import { dateStrip } from '@/lib/games-map'
import { loadGame, viewerLevel } from '@/lib/server/games'
import { getRouter } from '@/lib/server/map-api'
import { STRIP_DAYS } from '@/lib/server/games-map'
import { loadPreferences } from '@/lib/server/preferences'
import { loadOpenStrengths } from '@/lib/server/strengths'
import { requireSession } from '@/lib/server/session'
import { venueStatusesById } from '@scm/core'
import { getDb } from '@/lib/server/db'

type Params = { gameId: string; locale: string }

export async function generateMetadata() {
  const t = await getTranslations('GameDetail')
  return { title: t('metaTitle') }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const STATE_TONE: Record<GamePlaceView['state'], Tone> = {
  confirmed: 'ok',
  offered: 'warn',
  waitlisted: 'mute',
  requested: 'mute',
  left: 'mute',
  removed: 'mute',
  declined: 'mute',
  lapsed: 'mute',
  no_show: 'bad',
}

/**
 * One game individual players join (ADR 0053): the card, the viewer's place and what they can
 * do with it, the line-up for the people in the game, and the organiser's controls.
 */
export default async function GamePage({
  params,
  searchParams,
}: {
  params: Promise<Params>
  searchParams: Promise<{
    t?: string
    sport?: string
    days?: string
    area?: string
    level?: string
  }>
}) {
  const { gameId } = await params
  const { t: shareToken, ...asked } = await searchParams
  if (!UUID.test(gameId)) notFound()
  const session = await requireSession()
  const found = await loadGame(session, gameId, shareToken)
  if (!found) notFound()

  const [t, tMatch, tSports, tDeck, locale, venueStatus, level, prefs] = await Promise.all([
    getTranslations('GameDetail'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getTranslations('GamesMap.deck'),
    getLocale(),
    found.venue.venueId
      ? venueStatusesById(await getDb(), [found.venue.venueId]).then((v) => v[0]?.status ?? null)
      : null,
    viewerLevel(session),
    loadPreferences(session),
  ])
  // Somebody who has deleted their account left their place without a name (ADR 0069).
  const former = t('formerPlayer')
  const game = {
    ...found,
    organiserName: found.organiserName || former,
    places: found.places.map((p) => ({ ...p, displayName: p.displayName || former })),
  }
  const now = new Date()
  // Somebody sent here by the landing goes back to what they chose there (ADR 0063).
  const back = gamesQuery(parseChoices(asked, finderDays(now), AREAS), dateStrip(now, STRIP_DAYS))
  const card = fromGame(game, { venueStatus, level, myPlace: game.myPlace?.state ?? null })
  const organiser = game.viewerRole === 'organiser'
  // The organiser's own words are the title when they are title-sized; else what kind of game.
  const title = isTitle(card.note)
    ? card.note
    : tMatch(`titles.${game.format}`, { host: card.hostName })
  const start = new Date(game.startsAt)
  const word = dayWord(start, now)
  const day = word
    ? tMatch(`day.${word}`)
    : `${formatWeekday(start, locale)} ${formatDayMonth(start, locale)}`
  const sportKey = game.sport as Parameters<typeof tSports>[0]
  const { location } = game.venue
  const place = game.myPlace
  const strengths =
    session &&
    start <= now &&
    (await loadOpenStrengths(session)).some((o) => o.source === 'game' && o.id === game.id)
      ? (await getTranslations('Card.strengths'))('open')
      : null
  const started = start.getTime() <= now.getTime()
  const mayJoin =
    game.status === 'open' &&
    !started &&
    !organiser &&
    (!place || place.state === 'left' || place.state === 'lapsed')
  const time = formatTime(start, locale)
  // Who stands on the court (ADR 0065): the viewer when they are in, the empty kit while a place is
  // free, else a thing. Never somebody drawn who could be taken for a player of this game. The kit is
  // the same element before and after joining, so the rig can play that moment; a figure the viewer
  // chose comes in its place.
  const cancelled = game.status === 'cancelled'
  const isIn = place?.state === 'confirmed'
  const chosen = figureOf(prefs?.figure) !== null
  const figure =
    cancelled || (!isIn && game.placesLeft <= 0) ? (
      <CourtThing id={game.id} sport={game.sport} cancelled={cancelled} />
    ) : isIn && chosen ? (
      <OwnFigure sport={game.sport} figure={prefs?.figure} move="play" />
    ) : (
      <Player
        key="player"
        sport={game.sport}
        moment={(seedOf(game.id) % 3) as Moment}
        worn={isIn}
        joins={!chosen && (mayJoin || isIn)}
      />
    )

  return (
    <>
      <SportHero
        sport={game.sport}
        kick={time}
        figures={figure}
        off={cancelled}
        aria-labelledby="game-title"
      >
        <Link href={`/games${back}`} className="hero-back">
          <Icon name="back" className="size-4" />
          {t('back')}
        </Link>
        <h1 id="game-title" className="hero-title">
          {title}
        </h1>
        <p className="hero-line">
          {t.rich('hero.where', {
            time,
            day: day.toLocaleLowerCase(locale),
            venue: () => (
              <>
                {card.venue.name || tMatch('venueTbc')}
                {location && <Distance {...location} separator=", " />}
              </>
            ),
          })}{' '}
          {t('hero.what', {
            sport: tSports.has(sportKey) ? tSports(sportKey) : game.sport,
            format: tMatch(`formats.${game.format}`).toLocaleLowerCase(locale),
            level: levelPhrase(card, tMatch),
          })}{' '}
          {organiser ? t('organiserSubtitle') : t('subtitle', { organiser: card.hostName })}
        </p>
        {/* The shirts of the card: who is going, and the viewer's own or next place. */}
        <p className="hero-shirts">
          <ShirtLine
            places={{
              taken: game.taken,
              capacity: game.capacity,
              mine:
                place?.state === 'confirmed'
                  ? 'in'
                  : game.placesLeft > 0 && (mayJoin || place?.state === 'requested')
                    ? 'next'
                    : null,
            }}
            label={tMatch('card.places', { taken: game.taken, capacity: game.capacity })}
            you={tDeck('you')}
          />
          <b aria-hidden>
            {game.taken}/{game.capacity}
          </b>
        </p>
        <div className="hero-actions">
          {mayJoin && (
            <JoinButton
              gameId={game.id}
              label={joinLabel(game, t)}
              note={
                game.placesLeft > 0
                  ? tMatch('status.placesLeft', { count: game.placesLeft })
                  : undefined
              }
              shareToken={shareToken}
              positions={openPositions(game, t, tMatch)}
            />
          )}
          {location && getRouter() ? (
            // The way on our own map (ADR 0067), which also opens Google Maps.
            <Link
              href={`/games?${new URLSearchParams({ to: game.id, ...(shareToken && { t: shareToken }) })}`}
              className={mayJoin ? 'btn btn-secondary' : 'btn btn-primary'}
            >
              <Icon name="directions" className="size-[1.125rem]" />
              {t('directions')}
            </Link>
          ) : (
            location && (
              <a
                href={directionsUrl(location)}
                target="_blank"
                rel="noreferrer"
                className={mayJoin ? 'btn btn-secondary' : 'btn btn-primary'}
              >
                <Icon name="directions" className="size-[1.125rem]" />
                {t('directions')}
              </a>
            )
          )}
        </div>
      </SportHero>
      <div className="game-page" style={sportStyle(game.sport)}>
        <div>
          <MyPlace
            game={game}
            now={now}
            locale={locale}
            t={t}
            tMatch={tMatch}
            strengths={strengths}
          />
          {organiser && <OrganiserControls game={game} now={now} t={t} />}
          <LineUp
            game={game}
            now={now}
            t={t}
            tMatch={tMatch}
            mayJoin={mayJoin}
            you={tDeck('you')}
          />
        </div>
        <div>
          <Before
            game={game}
            note={isTitle(card.note) ? null : card.note}
            host={card.hostName}
            level={levelOf(card, tMatch)}
            when={t('timeValue', {
              start: time,
              end: formatTime(game.endsAt, locale),
              day: `${formatWeekday(start, locale)} ${formatDayMonth(start, locale)}`,
            })}
            locale={locale}
            t={t}
          >
            {location && (
              <VenueMap
                lat={location.lat}
                lng={location.lng}
                sport={game.sport}
                label={t('mapLabel', { venue: card.venue.name || tMatch('venueTbc') })}
              />
            )}
          </Before>
          {organiser && game.events.length > 0 && <Log game={game} locale={locale} t={t} />}
        </div>
      </div>
    </>
  )
}

/** Short enough for the hero, on one line. */
const isTitle = (note: string | null): note is string =>
  note !== null && note.length <= 60 && !note.includes('\n')

type T = Awaited<ReturnType<typeof getTranslations<'GameDetail'>>>
type TMatch = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/**
 * Who hosts it and how they keep their word, from when to when, the level in a whole sentence (the
 * card only has room for its mark), then price, join mode, leave cut-off, address and the organiser's words: what a player agrees to.
 */
function Before({
  game,
  note,
  host,
  level,
  when,
  locale,
  t,
  children,
}: {
  game: GameView
  note: string | null
  host: string
  level: ReturnType<typeof levelOf>
  when: string
  locale: string
  t: T
  children: ReactNode
}) {
  const record = game.hostReliability
  const rows: [string, ReactNode][] = [
    [
      t('hostLabel'),
      <span key="host" className="before-host">
        <i aria-hidden>{initialOf(host)}</i>
        <span>
          <b>{host}</b>
          <small data-host-record>
            {record.kind === 'new'
              ? t('hostRecord.new')
              : t(`hostRecord.${record.kind}`, {
                  hosted: record.hosted,
                  percent: record.kind === 'rate' ? record.percent : 100,
                })}
          </small>
        </span>
      </span>,
    ],
    [t('timeLabel'), when],
    [t('levelLabel'), <LevelMark key="level" kind={level.kind} label={level.say} />],
    [t('priceLabel'), game.pricePerPerson ? formatVnd(game.pricePerPerson) : t('priceFree')],
    [t('joinModeLabel'), t(`joinMode.${game.joinMode}`)],
    [
      t('leaveLabel'),
      game.leaveCutoffHours === 0
        ? t('leaveAnytime')
        : t('leaveBefore', { time: formatDateTime(game.leaveFreeUntil, locale) }),
    ],
  ]
  if (game.waitlisted > 0)
    rows.push([t('waitlistLabel'), t('waitlistValue', { count: game.waitlisted })])
  if (game.venue.address) rows.push([t('addressLabel'), game.venue.address])
  if (note)
    rows.push([
      t('hostSays', { host }),
      <span key="note" className="whitespace-pre-line">
        {note}
      </span>,
    ])
  return (
    <Section id="before" title={t('before')}>
      <dl className="before">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </Section>
  )
}

const ENDED = ['left', 'removed', 'declined', 'lapsed'] as const
function isEnded(s: GamePlaceView['state']): s is (typeof ENDED)[number] {
  return (ENDED as readonly string[]).includes(s)
}

function joinLabel(game: GameView, t: T) {
  if (game.joinMode === 'request') return t('actions.ask')
  return game.placesLeft > 0 ? t('actions.join') : t('actions.joinWaitlist')
}

/** The viewer's held place: state, payment and position. */
function Ticket({
  game,
  place,
  t,
  tMatch,
  children,
}: {
  game: GameView
  place: NonNullable<GameView['myPlace']>
  t: T
  tMatch: TMatch
  children: ReactNode
}) {
  const headline =
    place.state === 'confirmed'
      ? tMatch('status.joined')
      : place.state === 'offered' || place.state === 'waitlisted' || place.state === 'requested'
        ? tMatch(`status.${place.state}`)
        : t(`state.${place.state}`)
  const badges: TicketBadge[] = [
    {
      key: 'state',
      tone: STATE_TONE[place.state],
      label:
        place.state === 'waitlisted'
          ? t('state.waitlistedAt', { position: place.waitlistPosition ?? 1 })
          : t(`state.${place.state}`),
    },
  ]
  if (place.amountDue > 0 && place.state === 'confirmed')
    badges.push(
      place.paidAt
        ? { key: 'paid', tone: 'ok', label: t('state.paid') }
        : { key: 'paid', tone: 'warn', label: t('state.unpaid') },
    )
  if (place.position)
    badges.push({ key: 'position', tone: 'mute', label: tMatch(`positions.${place.position}`) })
  if (place.isOrganiser) badges.push({ key: 'organiser', tone: 'mute', label: t('organiserTag') })
  return (
    <PlaceTicket sport={game.sport} label={t('ticketLabel')} headline={headline} badges={badges}>
      {children}
    </PlaceTicket>
  )
}

/** Positions to pick from when joining (fill-in by position). */
const openPositions = (game: GameView, t: T, tMatch: TMatch) =>
  game.positions
    ?.filter((p) => p.taken < p.capacity || game.placesLeft === 0)
    .map((p) => ({
      id: p.position,
      label: t('positionLeft', {
        position: tMatch(`positions.${p.position}`),
        count: p.capacity - p.taken,
      }),
    }))

/** The viewer's place: its state in words, and what they can do with it. */
async function MyPlace({
  game,
  now,
  locale,
  t,
  tMatch,
  strengths,
}: {
  game: GameView
  now: Date
  locale: string
  t: T
  tMatch: TMatch
  /** Words of the way to the strengths page, while it is open. */
  strengths: string | null
}) {
  const place = game.myPlace
  const started = new Date(game.startsAt).getTime() <= now.getTime()
  const late = now.getTime() >= new Date(game.leaveFreeUntil).getTime()
  const canJoin = game.status === 'open' && !started
  const leaveConfirm = (taken: boolean) =>
    taken && late && !place?.isOrganiser
      ? { message: t('lateWarning'), action: t('actions.leaveAnyway') }
      : null
  const ended = place && isEnded(place.state) ? place.state : null
  let body: ReactNode
  if (!place || ended) {
    const endedNote = ended ? <p className="text-sm">{t(`ended.${ended}`)}</p> : null
    const closed = !canJoin && (
      <p className="text-sm text-muted-foreground">
        {game.status === 'cancelled'
          ? t('closed.cancelled')
          : started
            ? t('closed.started')
            : t('closed.locked')}
      </p>
    )
    const mayRejoin = !place || place.state === 'left' || place.state === 'lapsed'
    const hint =
      !canJoin || !mayRejoin || game.viewerRole === 'organiser'
        ? null
        : game.joinMode === 'request'
          ? t('requestHint')
          : game.placesLeft === 0
            ? t('fullHint', { count: game.waitlisted })
            : null
    const notPlaying = game.viewerRole === 'organiser' && !place ? t('organiserNotPlaying') : null
    // An open game with room: the hero's button says it all.
    if (!endedNote && !closed && !hint && !notPlaying) return null
    body = (
      <div className="place-panel space-y-2">
        {endedNote}
        {closed}
        {[hint, notPlaying].map(
          (line) =>
            line && (
              <p key={line} className="text-[0.9375rem]">
                {line}
              </p>
            ),
        )}
      </div>
    )
  } else if (place.state === 'confirmed') {
    body = (
      <div className="space-y-3">
        <Ticket game={game} place={place} t={t} tMatch={tMatch}>
          {!started && game.status !== 'cancelled' && !place.isOrganiser && (
            <LeaveButton gameId={game.id} label={t('actions.leave')} confirm={leaveConfirm(true)} />
          )}
        </Ticket>
        {place.amountDue > 0 && <Payment game={game} locale={locale} t={t} />}
      </div>
    )
  } else if (place.state === 'offered') {
    body = (
      <Ticket game={game} place={place} t={t} tMatch={tMatch}>
        <p className="font-semibold">{t('mine.offered')}</p>
        <p>{t('mine.offeredBy', { time: formatTime(place.offerExpiresAt!, locale) })}</p>
        <div className="flex flex-wrap gap-2">
          <ConfirmButton gameId={game.id} label={t('actions.confirm')} />
          <LeaveButton gameId={game.id} label={t('actions.pass')} confirm={leaveConfirm(true)} />
        </div>
      </Ticket>
    )
  } else if (place.state === 'waitlisted') {
    body = (
      <Ticket game={game} place={place} t={t} tMatch={tMatch}>
        <p>{t('mine.waitlistedHint')}</p>
        <LeaveButton gameId={game.id} label={t('actions.leaveWaitlist')} confirm={null} />
      </Ticket>
    )
  } else if (place.state === 'requested') {
    body = (
      <Ticket game={game} place={place} t={t} tMatch={tMatch}>
        <p>{t('mine.requested')}</p>
        <LeaveButton gameId={game.id} label={t('actions.withdraw')} confirm={null} />
      </Ticket>
    )
  } else {
    body = <p className="text-sm">{t('ended.no_show')}</p>
  }
  return (
    <Section id="my-place" title={t('myPlace')}>
      {body}
      {strengths && (
        <Link href={`/games/strengths/game/${game.id}`} className="btn btn-primary mt-4">
          {strengths}
        </Link>
      )}
    </Section>
  )
}

/** What the player owes the organiser, paid directly to the organiser's own account. */
function Payment({ game, locale, t }: { game: GameView; locale: string; t: T }) {
  const p = game.myPlace!
  if (p.paidAt)
    return (
      <p className="flex items-center gap-2 text-sm">
        <SolidIcon name="confirmed" className="size-4 shrink-0 text-success" />
        {t('paid', { amount: formatVnd(p.amountDue), time: formatDateTime(p.paidAt, locale) })}
      </p>
    )
  return (
    <div className="flex flex-col gap-4 rounded-[1.75rem] bg-surface p-4 sm:flex-row sm:items-start">
      {p.vietQr && (
        <PaymentQr payload={p.vietQr} label={t('qrLabel', { amount: formatVnd(p.amountDue) })} />
      )}
      <div className="min-w-0 space-y-2 text-sm">
        <dl className="space-y-2">
          <div>
            <dt className={labelClass}>{t('pay.amount')}</dt>
            <dd className="info-value text-2xl">{formatVnd(p.amountDue)}</dd>
          </div>
          {p.payee && (
            <div>
              <dt className={labelClass}>{t('pay.to')}</dt>
              <dd className="info-value">
                {p.payee.accountName} ·{' '}
                <span className="tabular-nums">{p.payee.accountNumber}</span>
              </dd>
            </div>
          )}
          {p.paymentRef && (
            <div>
              <dt className={labelClass}>{t('pay.reference')}</dt>
              <dd className="font-mono font-semibold tracking-wider">{p.paymentRef}</dd>
            </div>
          )}
        </dl>
        <p className="text-xs text-muted-foreground">
          {game.autoPaymentMatching ? t('pay.auto') : t('pay.manual')}
        </p>
      </div>
    </div>
  )
}

/** Lock, unlock, join mode, cancel and the share link: the organiser's game controls. */
function OrganiserControls({ game, now, t }: { game: GameView; now: Date; t: T }) {
  const started = new Date(game.startsAt).getTime() <= now.getTime()
  const live = game.status === 'open' || game.status === 'locked'
  const ops: { op: 'lock' | 'unlock' | 'requestMode' | 'instantMode'; label: string }[] = []
  if (live && !started) {
    if (game.status === 'open') ops.push({ op: 'lock', label: t('actions.lock') })
    else ops.push({ op: 'unlock', label: t('actions.unlock') })
    ops.push(
      game.joinMode === 'instant'
        ? { op: 'requestMode', label: t('actions.requestMode') }
        : { op: 'instantMode', label: t('actions.instantMode') },
    )
  }
  // Core lists the other players; the organiser's own place comes as myPlace.
  const all = [...game.places, ...(game.myPlace ? [game.myPlace] : [])]
  const requests = all.filter((p) => p.state === 'requested').length
  const unpaid = all.filter((p) => p.state === 'confirmed' && p.paid === false).length
  const shareUrl =
    game.shareToken && game.visibility === 'unlisted'
      ? `/games/${game.id}?t=${encodeURIComponent(game.shareToken)}`
      : null
  return (
    <Section id="organiser" title={t('organiser')}>
      <div className="space-y-4">
        {/* The organiser's counts, on neutral tiles (calm: the night surface is for matches). */}
        <StatRow
          label={t('boardLabel')}
          stats={[
            { label: t('state.confirmed'), value: `${game.taken}/${game.capacity}` },
            { label: t('state.waitlisted'), value: game.waitlisted },
            { label: t('boardRequests'), value: requests },
            { label: t('state.unpaid'), value: unpaid },
          ]}
        />
        {game.status === 'cancelled' ? (
          <p className="text-sm text-muted-foreground">{t('closed.cancelled')}</p>
        ) : (
          <GameControls
            gameId={game.id}
            ops={ops}
            cancel={
              live && !started
                ? {
                    label: t('actions.cancel'),
                    message: t('cancelWarning', { count: game.taken + game.waitlisted }),
                    action: t('actions.cancelConfirm'),
                  }
                : null
            }
          />
        )}
        {shareUrl && (
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{t('unlistedHint')}</p>
            <ShareLink url={shareUrl} label={t('actions.copyLink')} copied={t('copied')} />
          </div>
        )}
      </div>
    </Section>
  )
}

/** The viewer holds a place in the line (in, confirming or waiting). */
function inLine(game: GameView): boolean {
  const s = game.myPlace?.state
  return s === 'confirmed' || s === 'offered' || s === 'waitlisted'
}

const ORDER: GamePlaceView['state'][] = [
  'requested',
  'offered',
  'confirmed',
  'waitlisted',
  'no_show',
  'left',
  'lapsed',
  'removed',
  'declined',
]

/**
 * The court with a shirt per place, then the people in the game. Core gives their names only to
 * someone in it or running it; anyone else sees the counts. The organiser also sees requests, payments and people who left. */
function LineUp({
  game,
  now,
  t,
  tMatch,
  mayJoin,
  you,
}: {
  game: GameView
  now: Date
  t: T
  tMatch: TMatch
  /** The viewer could take a free place. */
  mayJoin: boolean
  /** The word on the viewer's shirt. */
  you: string
}) {
  const organiser = game.viewerRole === 'organiser'
  const started = new Date(game.startsAt).getTime() <= now.getTime()
  // Core lists the other players; the viewer's own place comes as myPlace.
  const mine = inLine(game) ? game.myPlace : null
  const people = [...game.places, ...(mine ? [mine] : [])].sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0),
  )
  const requests = people.filter((p) => p.state === 'requested').length
  const label = t('placesValue', { taken: game.taken, capacity: game.capacity })
  const state = game.myPlace?.state
  return (
    <Section
      id="line-up"
      title={t('lineUpCount', { count: game.taken, capacity: game.capacity })}
      aside={organiser && requests > 0 ? t('requests', { count: requests }) : undefined}
    >
      <div className="game-court">
        <CourtLineUp
          sport={game.sport}
          capacity={game.capacity}
          taken={game.taken}
          you={
            state === 'confirmed' || state === 'offered'
              ? 'in'
              : state === 'waitlisted' || state === 'requested'
                ? 'waiting'
                : null
          }
          youLabel={you}
          initials={game.places
            .filter((p) => p.state === 'confirmed')
            .map((p) => initialOf(givenName(p.displayName)))}
          label={label}
        />
      </div>
      <ul className="people" data-plain={organiser ? undefined : true}>
        {people.map((p) => {
          const ops: {
            op: 'accept' | 'remove' | 'paid' | 'unpaid' | 'noShow'
            label: string
            aria: string
          }[] = []
          const who = { name: p.displayName }
          if (organiser && game.status !== 'cancelled' && p.id !== mine?.id) {
            if (p.state === 'requested') {
              ops.push({ op: 'accept', label: t('actions.accept'), aria: t('aria.accept', who) })
              ops.push({ op: 'remove', label: t('actions.decline'), aria: t('aria.decline', who) })
            } else if (['confirmed', 'offered', 'waitlisted'].includes(p.state)) {
              if (p.state === 'confirmed' && p.paid === false)
                ops.push({
                  op: 'paid',
                  label: t('actions.markPaid'),
                  aria: t('aria.markPaid', who),
                })
              if (p.state === 'confirmed' && p.paid === true)
                ops.push({
                  op: 'unpaid',
                  label: t('actions.markUnpaid'),
                  aria: t('aria.markUnpaid', who),
                })
              if (started && p.state === 'confirmed' && !p.isOrganiser)
                ops.push({ op: 'noShow', label: t('actions.noShow'), aria: t('aria.noShow', who) })
              if (!started && !p.isOrganiser)
                ops.push({ op: 'remove', label: t('actions.remove'), aria: t('aria.remove', who) })
            }
          }
          return (
            <li key={p.id}>
              <span aria-hidden className="initial">
                {initialOf(givenName(p.displayName))}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {p.displayName}
                  {(p.isOrganiser || p.id === mine?.id) && (
                    <span className="info-label ml-2 text-muted-foreground">
                      {[p.id === mine?.id && t('youTag'), p.isOrganiser && t('organiserTag')]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </p>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  <li>
                    <Tag tone={STATE_TONE[p.state]}>
                      {p.state === 'waitlisted'
                        ? t('state.waitlistedAt', { position: p.waitlistPosition ?? 1 })
                        : t(`state.${p.state}`)}
                    </Tag>
                  </li>
                  {p.position && (
                    <li>
                      <Tag tone="mute">{tMatch(`positions.${p.position}`)}</Tag>
                    </li>
                  )}
                  {p.late && (
                    <li>
                      <Tag tone="warn">{t('state.late')}</Tag>
                    </li>
                  )}
                  {organiser && p.paid === true && (
                    <li>
                      <Tag tone="ok">{t('state.paid')}</Tag>
                    </li>
                  )}
                  {organiser && p.paid === false && p.state === 'confirmed' && (
                    <li>
                      <Tag tone="mute">{t('state.unpaid')}</Tag>
                    </li>
                  )}
                </ul>
              </div>
              {ops.length > 0 && <PlaceButtons gameId={game.id} placeId={p.id} ops={ops} />}
            </li>
          )
        })}
        {game.placesLeft > 0 && game.status === 'open' && !started && (
          <li className="free">
            <span aria-hidden className="initial">
              +
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{t('freePlaces', { count: game.placesLeft })}</p>
              {mayJoin && <p className="text-sm text-muted-foreground">{t('couldBeYou')}</p>}
            </div>
          </li>
        )}
      </ul>
    </Section>
  )
}

/** The organiser's log of the game, newest first. */
function Log({ game, locale, t }: { game: GameView; locale: string; t: T }) {
  return (
    <Section id="log" title={t('log')}>
      <ol className="space-y-1.5 info-label rounded-[1.75rem] bg-surface p-4">
        {game.events.slice(0, 20).map((e) => (
          <li key={e.id} className="flex gap-3">
            <span className="w-32 shrink-0 text-muted-foreground">
              {formatDateTime(e.at, locale)}
            </span>
            <span>
              {t(`events.${e.kind}`, { name: e.playerName ?? '' })}
              {e.late && ` · ${t('state.late')}`}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  )
}
