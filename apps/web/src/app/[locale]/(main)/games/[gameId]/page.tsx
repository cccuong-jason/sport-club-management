import type { GamePlaceView, GameView } from '@scm/contract'
import { venueStatusesById } from '@scm/core'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ComponentProps, ReactNode } from 'react'
import {
  CancelGame,
  ConfirmButton,
  CopyButton,
  GameControls,
  JoinButton,
  LeaveButton,
  PlaceButtons,
  ShareButton,
} from '@/components/games/GameButtons'
import { JOIN_FORM } from '@/components/games/button-styles'
import { PaymentQr } from '@/components/games/PaymentQr'
import { VenueMap } from '@/components/games/VenueMap'
import { Icon } from '@/components/icons/Icon'
import { SolidIcon } from '@/components/icons/SolidIcon'
import { EmptyState } from '@/components/layout/EmptyState'
import { DateBlock, Dock, Panel, Stage, StatRow } from '@/components/layout/parts'
import { Choice } from '@/components/play/Choice'
import { LineUp, courtStyle } from '@/components/play/Court'
import { Levels } from '@/components/play/LevelPicture'
import { initialOf, levelKind, levelName } from '@/components/match/card-text'
import { fromGame } from '@/components/match/data'
import { Distance } from '@/components/match/Distance'
import { Link } from '@/i18n/routing'
import { AREAS } from '@/lib/cities'
import { gamesQuery, parseChoices } from '@/lib/finder'
import { finderDays } from '@/lib/finder-days'
import { districtNumber, formatDateTime, formatTime, formatVnd, givenName } from '@/lib/format'
import { dateStrip } from '@/lib/games-map'
import { getDb } from '@/lib/server/db'
import { loadGame, viewerLevel } from '@/lib/server/games'
import { STRIP_DAYS } from '@/lib/server/games-map'
import { getRouter } from '@/lib/server/map-api'
import { requireSession } from '@/lib/server/session'
import { loadOpenStrengths } from '@/lib/server/strengths'
import { directionsUrl } from '@/lib/week'
import { whenPhrase } from '@/lib/when'

type Params = { gameId: string; locale: string }

export async function generateMetadata() {
  const t = await getTranslations('GameDetail')
  return { title: t('metaTitle') }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * One game individual players join (ADR 0053, 0078): the stage says when, the first panel what and for
 * whom in one sentence, then a panel each for the viewer's place, the line-up, the venue, what to know
 * before and the organiser's tools; the dock holds the one thing to do next.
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

  const [t, tEmpty, tLead, tMatch, tSports, locale, venueStatus, level] = await Promise.all([
    getTranslations('GameDetail'),
    getTranslations('States.empty'),
    getTranslations('Lead.game'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getLocale(),
    found.venue.venueId
      ? venueStatusesById(await getDb(), [found.venue.venueId]).then((v) => v[0]?.status ?? null)
      : null,
    viewerLevel(session),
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
  const end = new Date(game.endsAt)
  const cancelled = game.status === 'cancelled'
  const over = cancelled || end <= now
  const isIn = place?.state === 'confirmed'
  const live = !over && !started
  const when = whenPhrase(start, locale, now)
  const districtNo = game.venue.district && districtNumber(game.venue.district)
  const area = districtNo
    ? tMatch('district', { number: districtNo }).replace(' ', '\u00a0')
    : game.venue.district
  const { levelMin: min, levelMax: max } = game
  const fit = levelKind(card)
  const about = {
    sport:
      game.sport !== 'other' && tSports.has(sportKey)
        ? tSports(sportKey).toLocaleLowerCase(locale)
        : tLead('sportOther'),
    when,
    level:
      min <= 1 && max >= 5
        ? tLead('levelAny')
        : min === max
          ? tLead('levelOne', { min: levelName(min, tMatch).toLocaleLowerCase() })
          : tLead('levelRange', {
              min: levelName(min, tMatch).toLocaleLowerCase(),
              max: levelName(max, tMatch).toLocaleLowerCase(),
            }),
  }
  const lead = over
    ? tLead('leadOver')
    : started
      ? tLead('leadStarted')
      : [
          area ? tLead('lead', { ...about, area }) : tLead('leadNoArea', about),
          // How it compares with the viewer's own level, when that is known.
          !organiser && fit !== 'any' && fit !== 'range' && tLead(fit),
        ]
          .filter(Boolean)
          .join(' ')
  const venue = card.venue.name || tMatch('venueTbc')
  // An unlisted game is reached through its link only: without the link's token there is nothing to share.
  const token = game.shareToken ?? shareToken
  const share =
    live && (game.visibility !== 'unlisted' || token)
      ? {
          url: `/${locale}/games/${game.id}${game.visibility === 'unlisted' ? `?t=${encodeURIComponent(token!)}` : ''}`,
          title,
          label: t('actions.share'),
          copied: t('copied'),
        }
      : null
  // The way on our own map (ADR 0067), which also opens Google Maps.
  const way =
    location &&
    (getRouter()
      ? {
          href: `/games?${new URLSearchParams({ to: game.id, ...(shareToken && { t: shareToken }) })}`,
          own: true,
        }
      : { href: directionsUrl(location), own: false })
  const directions = (className: string) =>
    way && (
      <Directions {...way} className={className}>
        {t('directions')}
      </Directions>
    )

  // The one main action: what the viewer most likely came for, by where they stand.
  const shareMain = share && <ShareButton {...share} className="btn btn-primary" />
  const findGame = (
    <Link href={`/games${back}`} className="btn btn-primary">
      {t('actions.findGame')}
    </Link>
  )
  const main = strengths ? (
    <Link href={`/games/strengths/game/${game.id}`} className="btn btn-primary">
      {strengths}
    </Link>
  ) : over ? (
    findGame
  ) : mayJoin ? (
    <JoinButton gameId={game.id} label={joinLabel(game, t)} shareToken={shareToken} />
  ) : place?.state === 'offered' ? (
    <ConfirmButton gameId={game.id} label={t('actions.confirm')} />
  ) : isIn && !organiser ? (
    (directions('btn btn-primary') ?? shareMain)
  ) : organiser ? (
    (shareMain ?? directions('btn btn-primary'))
  ) : place?.state === 'requested' || place?.state === 'waitlisted' ? (
    share && <ShareButton {...share} className="btn btn-secondary" />
  ) : (
    findGame
  )
  const waysInDock = isIn && !organiser && !strengths && !over && way
  const sharedInDock =
    organiser || place?.state === 'requested' || place?.state === 'waitlisted' || (isIn && !way)
  const positions = mayJoin ? openPositions(game, t, tMatch) : undefined
  const people = [...game.places, ...(inLine(game) && game.myPlace ? [game.myPlace] : [])]
  const requests = organiser && !cancelled ? people.filter((p) => p.state === 'requested') : []

  return (
    <>
      <Stage
        sport={game.sport}
        off={over}
        low={cancelled}
        back={{ href: `/games${back}`, label: t('back') }}
        action={share && !sharedInDock && <ShareButton {...share} className="stage-button" icon />}
        day={
          <DateBlock
            large
            date={start}
            locale={locale}
            now={now}
            state={over ? 'past' : isIn ? 'accepted' : undefined}
          />
        }
        kick={time}
        line={tLead('stage', {
          when: when.charAt(0).toLocaleUpperCase(locale) + when.slice(1),
          minutes: Math.round((end.getTime() - start.getTime()) / 60_000),
        })}
        titleId="game-title"
      />
      <div className={cancelled ? undefined : 'with-dock'}>
        <div className="panels">
          {cancelled && (
            <EmptyState heading="p" state="rain" title={tEmpty('cancelled')}>
              <Link href={`/games${back}`} className="state-btn">
                {tEmpty('another')}
              </Link>
            </EmptyState>
          )}
          <Panel
            page
            id="game-title"
            tone={over ? 'past' : undefined}
            title={title}
            // The low stage has no room for the day.
            text={cancelled ? formatDateTime(start, locale) : lead}
          >
            {!over && (
              <div className="game-levels">
                <Levels sport={game.sport} min={min} max={max} />
              </div>
            )}
          </Panel>
          <MyPlace
            game={game}
            started={started}
            over={over}
            locale={locale}
            when={when}
            t={t}
            tLead={tLead}
            tMatch={tMatch}
          />
          {requests.length > 0 && (
            <Panel
              id="requests"
              tone="attention"
              title={t('requests')}
              text={tLead('organiser', { count: requests.length })}
            >
              <People game={game} people={requests} started={started} t={t} tMatch={tMatch} />
            </Panel>
          )}
          <Panel
            id="line-up"
            title={t('lineUp')}
            aside={
              live &&
              game.status === 'open' && (
                <b className="panel-key">
                  {game.placesLeft > 0
                    ? tMatch('status.placesLeft', { count: game.placesLeft })
                    : tMatch('status.full')}
                </b>
              )
            }
            text={lineUpSay(game, { live, mayJoin }, tLead)}
          >
            <div className="game-court" style={courtStyle(game.sport)}>
              <LineUp
                sport={game.sport}
                format={game.format}
                capacity={game.capacity}
                taken={game.taken}
                positions={game.positions}
                sides={game.sides}
                mine={isIn ? place : null}
              />
            </div>
            {positions && positions.length > 0 && (
              // The dock's button sends it: they are one form.
              <div className="game-position">
                <h3>{t('position')}</h3>
                <Choice
                  name="position"
                  form={JOIN_FORM}
                  label={t('position')}
                  options={positions}
                  initial={positions[0]!.id}
                  look="tiles"
                />
              </div>
            )}
          </Panel>
          <div className="panels panels-pair">
            <Panel id="venue" flush>
              {location && (
                <VenueMap
                  lat={location.lat}
                  lng={location.lng}
                  sport={game.sport}
                  label={t('mapLabel', { venue })}
                />
              )}
              <div className="panel-in game-venue">
                <div>
                  <h2 id="venue" className="panel-title">
                    {venue}
                  </h2>
                  {(game.venue.address ?? area) && (
                    <p className="panel-text">{game.venue.address ?? area}</p>
                  )}
                  {location && (
                    <p className="panel-say">
                      <Distance {...location} sentence />
                    </p>
                  )}
                </div>
                {!over && !waysInDock && directions('btn btn-secondary btn-small')}
              </div>
            </Panel>
            <Before
              game={game}
              titled={title === card.note}
              note={isTitle(card.note) ? null : card.note}
              host={card.hostName}
              mayJoin={mayJoin}
              live={live}
              now={now}
              locale={locale}
              t={t}
              tLead={tLead}
            />
          </div>
          {organiser && <OrganiserTools game={game} live={live} t={t} tLead={tLead} />}
          {people.length > requests.length && (
            <Panel
              id="people"
              title={t('people')}
              text={tLead(organiser ? 'peopleTools' : over ? 'peopleOver' : 'people')}
            >
              <People
                game={game}
                people={people.filter((p) => !requests.includes(p))}
                started={started}
                t={t}
                tMatch={tMatch}
              />
            </Panel>
          )}
          {organiser && game.events.length > 0 && (
            <Log game={game} locale={locale} t={t} tLead={tLead} />
          )}
          {/* What cannot be taken back, at the very end. */}
          {live && isIn && !place.isOrganiser && (
            <LeaveButton
              gameId={game.id}
              label={t('actions.leave')}
              confirm={leaveConfirm(game, now, t)}
              last
            />
          )}
          {live && organiser && (game.status === 'open' || game.status === 'locked') && (
            <CancelGame
              gameId={game.id}
              label={t('actions.cancel')}
              message={t('cancelWarning', { count: game.taken + game.waitlisted })}
              action={t('actions.cancelConfirm')}
            />
          )}
        </div>
        {!cancelled && (
          <Dock
            label={t('dock')}
            fact={
              over
                ? undefined
                : {
                    value: game.pricePerPerson ? formatVnd(game.pricePerPerson) : t('priceFree'),
                    label: t('priceLabel'),
                  }
            }
          >
            {main}
            {share && !sharedInDock && (
              <ShareButton {...share} className="btn btn-secondary dock-more" />
            )}
          </Dock>
        )}
      </div>
    </>
  )
}

/** The way there: on our own map, or on Google Maps where our router does not run. */
function Directions({
  href,
  own,
  className,
  children,
}: {
  href: string
  own: boolean
  className: string
  children: ReactNode
}) {
  const inner = (
    <>
      <Icon name="directions" className="size-5" />
      {children}
    </>
  )
  return own ? (
    <Link href={href} className={className}>
      {inner}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {inner}
    </a>
  )
}

/** A late leave counts on the player's record, so it asks once more. */
const leaveConfirm = (game: GameView, now: Date, t: T) =>
  now >= new Date(game.leaveFreeUntil) && !game.myPlace?.isOrganiser
    ? { message: t('lateWarning'), action: t('actions.leaveAnyway') }
    : null

/** Short enough for the stage. */
const isTitle = (note: string | null): note is string =>
  note !== null && note.length <= 60 && !note.includes('\n')

type T = Awaited<ReturnType<typeof getTranslations<'GameDetail'>>>
type TLead = Awaited<ReturnType<typeof getTranslations<'Lead.game'>>>
type TMatch = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/** The line-up in a sentence, true for whoever looks at it. */
function lineUpSay(
  game: GameView,
  { live, mayJoin }: { live: boolean; mayJoin: boolean },
  t: TLead,
): string | null {
  const joined = game.taken
  if (!live) return joined > 0 ? t('lineupOver', { joined }) : null
  if (game.status === 'locked') return t('lineupLocked', { joined })
  const left = game.placesLeft
  if (left > 0) return joined > 0 ? t('lineup', { joined, left }) : t('lineupEmpty', { left })
  return [
    // The waitlist is an offer to somebody who is not in the game yet.
    t(mayJoin ? 'lineupFull' : 'lineupReady'),
    game.waitlisted > 0 && t('waitlist', { count: game.waitlisted }),
  ]
    .filter(Boolean)
    .join(' ')
}

/** What a player agrees to, in sentences: how one gets in, until when one may leave, and who hosts it. */
function Before({
  game,
  titled,
  note,
  host,
  mayJoin,
  live,
  now,
  locale,
  t,
  tLead,
}: {
  game: GameView
  /** The page's title is the host's own words, so the kind of game is said here. */
  titled: boolean
  note: string | null
  host: string
  mayJoin: boolean
  live: boolean
  now: Date
  locale: string
  t: T
  tLead: TLead
}) {
  const leaveBy = formatDateTime(game.leaveFreeUntil, locale)
  const late = now >= new Date(game.leaveFreeUntil)
  const anytime = game.leaveCutoffHours === 0
  const leave = anytime
    ? tLead('leaveAnytime')
    : late
      ? tLead('leaveLate')
      : game.viewerRole === 'organiser'
        ? tLead('leavePlayers', { leaveBy })
        : tLead('leaveUntil', { leaveBy })
  const rules = !live
    ? null
    : !mayJoin
      ? leave
      : anytime || late
        ? `${tLead(`how.${game.joinMode}`)} ${leave}`
        : tLead(game.joinMode === 'request' ? 'beforeApprove' : 'beforeOpen', { leaveBy })
  const record = game.hostReliability
  return (
    <Panel id="before" title={t('before')}>
      <div className="game-before">
        {titled && <p>{tLead(`kind.${game.format}`)}</p>}
        {rules && <p>{rules}</p>}
        <p data-host-record>
          {record.kind === 'new'
            ? tLead('host.new', { host })
            : tLead(`host.${record.kind}`, {
                host,
                hosted: record.hosted,
                percent: record.kind === 'rate' ? record.percent : 100,
              })}
        </p>
        {note && (
          <div>
            <b>{t('hostSays', { host })}</b>
            <p className="whitespace-pre-line">{note}</p>
          </div>
        )}
      </div>
    </Panel>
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

/** Positions to pick from when joining (fill-in by position). */
const openPositions = (game: GameView, t: T, tMatch: TMatch) =>
  game.positions
    ?.filter((p) => p.taken < p.capacity || game.placesLeft === 0)
    .map((p) => ({
      id: p.position,
      label: tMatch(`positions.${p.position}`),
      hint: tMatch('status.placesLeft', { count: Math.max(0, p.capacity - p.taken) }),
    }))

/** The viewer's place: its state in words, what they owe, and what they can do with it. */
function MyPlace({
  game,
  started,
  over,
  locale,
  when,
  t,
  tLead,
  tMatch,
}: {
  game: GameView
  started: boolean
  over: boolean
  locale: string
  /** The kick-off, as a sentence says it. */
  when: string
  t: T
  tLead: TLead
  tMatch: TMatch
}) {
  const place = game.myPlace
  if (!place) return null
  const { state } = place
  const position = place.position && tMatch(`positions.${place.position}`)
  if (state === 'confirmed') {
    // Over and nothing owed: there is nothing left to say.
    if (over && (place.amountDue === 0 || game.status === 'cancelled')) return null
    const owes = place.amountDue > 0 && !place.paidAt
    return (
      <Panel
        id="my-place"
        title={t('myPlace')}
        aside={owes && <b className="panel-key">{t('state.unpaid')}</b>}
        text={
          over
            ? tLead('joinedOver')
            : position
              ? tLead('joinedAt', { position: position.toLocaleLowerCase(locale), when })
              : tLead('joined', { when })
        }
      >
        {place.amountDue > 0 && <Payment game={game} locale={locale} t={t} tLead={tLead} />}
      </Panel>
    )
  }
  if (over) return null
  if (isEnded(state) || state === 'no_show')
    return <Panel id="my-place" title={t('myPlace')} text={t(`ended.${state}`)} />
  if (started) return null
  const offered = state === 'offered'
  return (
    <Panel id="my-place" title={t('myPlace')} tone={offered ? 'attention' : undefined}>
      {state !== 'requested' && (
        <p className="mt-1 font-semibold">
          {[
            offered
              ? t('mine.offered')
              : t('state.waitlistedAt', { position: place.waitlistPosition ?? 1 }),
            position,
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
      )}
      <p className="panel-say mb-3">
        {offered
          ? t('mine.offeredBy', { time: formatTime(place.offerExpiresAt!, locale) })
          : state === 'waitlisted'
            ? t('mine.waitlistedHint')
            : tLead('requested')}
      </p>
      <LeaveButton
        gameId={game.id}
        label={t(
          offered
            ? 'actions.pass'
            : state === 'waitlisted'
              ? 'actions.leaveWaitlist'
              : 'actions.withdraw',
        )}
        confirm={offered ? leaveConfirm(game, new Date(), t) : null}
      />
    </Panel>
  )
}

/** What the player owes the organiser, paid directly to the organiser's own account. */
function Payment({
  game,
  locale,
  t,
  tLead,
}: {
  game: GameView
  locale: string
  t: T
  tLead: TLead
}) {
  const p = game.myPlace!
  if (p.paidAt)
    return (
      <p className="mt-2 flex items-center gap-2 text-sm">
        <SolidIcon name="confirmed" className="size-4 shrink-0 text-success" />
        {t('paid', { amount: formatVnd(p.amountDue), time: formatDateTime(p.paidAt, locale) })}
      </p>
    )
  return (
    <>
      <p className="panel-say mt-3">
        {tLead(!p.vietQr ? 'unpaidNoCode' : game.autoPaymentMatching ? 'unpaidAuto' : 'unpaid')}
      </p>
      <div className="game-pay">
        {p.vietQr && (
          <PaymentQr payload={p.vietQr} label={t('qrLabel', { amount: formatVnd(p.amountDue) })} />
        )}
        <div className="grid min-w-0 gap-3">
          <dl className="facts">
            <div>
              <dt>{t('pay.amount')}</dt>
              <dd className="text-2xl">{formatVnd(p.amountDue)}</dd>
            </div>
            {p.payee && (
              <div>
                <dt>{t('pay.to')}</dt>
                <dd>
                  <span className="block">{p.payee.accountName}</span>
                  <span className="tabular-nums">{p.payee.accountNumber}</span>
                </dd>
              </div>
            )}
            {p.paymentRef && (
              <div data-wide>
                <dt>{t('pay.reference')}</dt>
                <dd className="game-pay-ref">
                  <b>{p.paymentRef}</b>
                  <CopyButton
                    text={p.paymentRef}
                    label={t('pay.copy')}
                    aria={t('pay.copyLabel')}
                    copied={t('pay.copied')}
                  />
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    </>
  )
}

/** The organiser's counts, and locking, reopening and the way players get in. */
function OrganiserTools({
  game,
  live,
  t,
  tLead,
}: {
  game: GameView
  live: boolean
  t: T
  tLead: TLead
}) {
  const ops: { op: 'lock' | 'unlock' | 'requestMode' | 'instantMode'; label: string }[] = []
  if (live && (game.status === 'open' || game.status === 'locked')) {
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
  return (
    <Panel
      id="organiser"
      title={t('organiser')}
      text={
        <>
          {game.myPlace ? tLead('tools') : t('organiserNotPlaying')}
          {game.visibility === 'unlisted' && ` ${t('unlistedHint')}`}
        </>
      }
    >
      <StatRow
        label={t('boardLabel')}
        stats={[
          { label: t('state.confirmed'), value: `${game.taken}/${game.capacity}` },
          { label: t('state.waitlisted'), value: game.waitlisted },
          { label: t('boardRequests'), value: all.filter((p) => p.state === 'requested').length },
          {
            label: t('state.unpaid'),
            value: all.filter((p) => p.state === 'confirmed' && p.paid === false).length,
          },
        ]}
      />
      {ops.length > 0 && <GameControls gameId={game.id} ops={ops} />}
    </Panel>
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
 * The people in the game. Core gives their names only to someone in it or running it; anyone else
 * sees the counts. The organiser also sees requests, payments and people who left.
 */
function People({
  game,
  people,
  started,
  t,
  tMatch,
}: {
  game: GameView
  people: GamePlaceView[]
  started: boolean
  t: T
  tMatch: TMatch
}) {
  const organiser = game.viewerRole === 'organiser'
  const mine = game.myPlace?.id
  const sorted = [...people].sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0),
  )
  return (
    <ul className="game-people" data-plain={organiser ? undefined : true}>
      {sorted.map((p) => {
        const ops: ComponentProps<typeof PlaceButtons>['ops'] = []
        const who = { name: p.displayName }
        if (organiser && game.status !== 'cancelled' && p.id !== mine) {
          if (p.state === 'requested') {
            ops.push({ op: 'accept', label: t('actions.accept'), aria: t('aria.accept', who) })
            ops.push({ op: 'remove', label: t('actions.decline'), aria: t('aria.decline', who) })
          } else if (['confirmed', 'offered', 'waitlisted'].includes(p.state)) {
            if (p.state === 'confirmed' && p.paid === false)
              ops.push({ op: 'paid', label: t('actions.markPaid'), aria: t('aria.markPaid', who) })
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
        const facts = [
          p.id === mine && t('youTag'),
          p.isOrganiser && t('organiserTag'),
          // "In" is what the list says already.
          p.state === 'waitlisted'
            ? t('state.waitlistedAt', { position: p.waitlistPosition ?? 1 })
            : // Requests have a panel of their own.
              !['confirmed', organiser && 'requested'].includes(p.state) && t(`state.${p.state}`),
          p.position && tMatch(`positions.${p.position}`),
          p.late && t('state.late'),
          organiser && p.paid === true && t('state.paid'),
          organiser && p.paid === false && p.state === 'confirmed' && t('state.unpaid'),
        ].filter(Boolean)
        return (
          <li key={p.id}>
            <span aria-hidden className="initial">
              {initialOf(givenName(p.displayName))}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{p.displayName}</p>
              {facts.length > 0 && <p className="panel-text">{facts.join(', ')}</p>}
            </div>
            {ops.length > 0 && <PlaceButtons gameId={game.id} placeId={p.id} ops={ops} />}
          </li>
        )
      })}
    </ul>
  )
}

/** The organiser's log of the game, newest first. */
function Log({ game, locale, t, tLead }: { game: GameView; locale: string; t: T; tLead: TLead }) {
  return (
    <Panel id="log" title={t('log')} text={tLead('log')}>
      <ol className="info-label mt-2 space-y-1.5">
        {game.events.slice(0, 20).map((e) => (
          <li key={e.id} className="flex gap-3">
            <span className="w-32 shrink-0 text-muted-foreground">
              {formatDateTime(e.at, locale)}
            </span>
            <span>
              {t(`events.${e.kind}`, { name: e.playerName ?? '' })}
              {e.late && `, ${t('state.late').toLocaleLowerCase(locale)}`}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  )
}
