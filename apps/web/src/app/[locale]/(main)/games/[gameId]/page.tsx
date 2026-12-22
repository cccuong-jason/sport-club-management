import type { GamePlaceView, GameView } from '@scm/contract'
import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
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
import { Icon } from '@/components/icons/Icon'
import { labelClass, PageHeader, Section, Stat, StatGrid, Surface } from '@/components/layout/page'
import { fromGame } from '@/components/match/data'
import { MatchCard } from '@/components/match/MatchCard'
import { Tag, type Tone } from '@/components/match/Tag'
import { Link } from '@/i18n/routing'
import { formatDateTime, formatDayMonth, formatTime, formatVnd, formatWeekday } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { loadGame } from '@/lib/server/games'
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
  searchParams: Promise<{ t?: string }>
}) {
  const { gameId } = await params
  const { t: shareToken } = await searchParams
  if (!UUID.test(gameId)) notFound()
  const session = await requireSession()
  const game = await loadGame(session, gameId, shareToken)
  if (!game) notFound()

  const [t, tMatch, locale, venueStatus] = await Promise.all([
    getTranslations('GameDetail'),
    getTranslations('Match'),
    getLocale(),
    game.venue.venueId
      ? venueStatusesById(await getDb(), [game.venue.venueId]).then((v) => v[0]?.status ?? null)
      : null,
  ])
  const now = new Date()
  const card = fromGame(game, { venueStatus, myPlace: game.myPlace?.state ?? null })
  const organiser = game.viewerRole === 'organiser'
  const title = tMatch(`titles.${game.format}`, { host: game.club?.name ?? game.organiserName })

  return (
    <div className="space-y-10">
      <div>
        <Link
          href="/games"
          className="inline-flex items-center gap-1 text-sm font-semibold text-action-ink underline-offset-4 hover:underline"
        >
          {t('back')}
        </Link>
      </div>
      <PageHeader
        title={title}
        subtitle={
          organiser ? t('organiserSubtitle') : t('subtitle', { organiser: game.organiserName })
        }
      />
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-8">
        <div className="space-y-4">
          {/* The card fills its parent's height in lists; here it takes its own. */}
          <div>
            <MatchCard d={card} now={now} withAction={false} />
          </div>
          {game.note && (
            <Surface className="p-4 text-sm">
              <p className={labelClass}>{t('note')}</p>
              <p className="mt-1 whitespace-pre-line">{game.note}</p>
            </Surface>
          )}
          <Rules game={game} locale={locale} t={t} />
        </div>
        <div className="min-w-0 space-y-10">
          <MyPlace
            game={game}
            shareToken={shareToken}
            now={now}
            locale={locale}
            t={t}
            tMatch={tMatch}
          />
          {organiser && <OrganiserControls game={game} now={now} t={t} />}
          {(game.places.length > 0 || inLine(game)) && (
            <LineUp game={game} now={now} t={t} tMatch={tMatch} />
          )}
          {organiser && game.events.length > 0 && <Log game={game} locale={locale} t={t} />}
        </div>
      </div>
    </div>
  )
}

type T = Awaited<ReturnType<typeof getTranslations<'GameDetail'>>>
type TMatch = Awaited<ReturnType<typeof getTranslations<'Match'>>>

/** Join mode, leave cut-off and who posted it: the rules a player agrees to by joining. */
function Rules({ game, locale, t }: { game: GameView; locale: string; t: T }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-2xl bg-surface p-4 text-sm">
      <div>
        <dt className={labelClass}>{t('joinModeLabel')}</dt>
        <dd className="mt-1 font-medium">{t(`joinMode.${game.joinMode}`)}</dd>
      </div>
      <div>
        <dt className={labelClass}>{t('leaveLabel')}</dt>
        <dd className="mt-1 font-medium">
          {game.leaveCutoffHours === 0
            ? t('leaveAnytime')
            : t('leaveBefore', { time: formatDateTime(game.leaveFreeUntil, locale) })}
        </dd>
      </div>
      <div>
        <dt className={labelClass}>{t('placesLabel')}</dt>
        <dd className="mt-1 font-medium tabular-nums">
          {t('placesValue', { taken: game.taken, capacity: game.capacity })}
        </dd>
      </div>
      <div>
        <dt className={labelClass}>{t('waitlistLabel')}</dt>
        <dd className="mt-1 font-medium tabular-nums">
          {t('waitlistValue', { count: game.waitlisted })}
        </dd>
      </div>
      <div>
        <dt className={labelClass}>{t('priceLabel')}</dt>
        <dd className="mt-1 font-medium tabular-nums">
          {game.pricePerPerson ? formatVnd(game.pricePerPerson) : t('priceFree')}
        </dd>
      </div>
    </dl>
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

/**
 * The viewer's held place as a Floodlight ticket: state, payment, position and kick-off. No stub
 * (card v3): the price is in the rules.
 */
function Ticket({
  game,
  place,
  now,
  locale,
  t,
  tMatch,
}: {
  game: GameView
  place: NonNullable<GameView['myPlace']>
  now: Date
  locale: string
  t: T
  tMatch: TMatch
}) {
  const start = new Date(game.startsAt)
  // The kick-off block's caption, as on the match card: tonight, today, tomorrow or the date.
  const word = dayWord(start, now)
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
    <PlaceTicket
      sport={game.sport}
      label={t('ticketLabel')}
      headline={headline}
      badges={badges}
      clock={{
        time: formatTime(start, locale),
        day: word
          ? tMatch(`day.${word}`)
          : `${formatWeekday(start, locale)} ${formatDayMonth(start, locale)}`,
      }}
    />
  )
}

/** The viewer's place: its state in words, and what they can do with it. */
async function MyPlace({
  game,
  shareToken,
  now,
  locale,
  t,
  tMatch,
}: {
  game: GameView
  shareToken?: string
  now: Date
  locale: string
  t: T
  tMatch: TMatch
}) {
  const place = game.myPlace
  const started = new Date(game.startsAt).getTime() <= now.getTime()
  const late = now.getTime() >= new Date(game.leaveFreeUntil).getTime()
  const canJoin = game.status === 'open' && !started
  const leaveConfirm = (taken: boolean) =>
    taken && late && !place?.isOrganiser
      ? { message: t('lateWarning'), action: t('actions.leaveAnyway') }
      : null
  const openPositions =
    game.positions
      ?.filter((p) => p.taken < p.capacity || game.placesLeft === 0)
      .map((p) => ({
        id: p.position,
        label: t('positionLeft', {
          position: tMatch(`positions.${p.position}`),
          count: p.capacity - p.taken,
        }),
      })) ?? undefined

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
    body = (
      <div className="space-y-3">
        {endedNote}
        {closed}
        {canJoin && mayRejoin && game.viewerRole !== 'organiser' && (
          <>
            {game.joinMode === 'request' && (
              <p className="text-sm text-muted-foreground">{t('requestHint')}</p>
            )}
            {game.joinMode === 'instant' && game.placesLeft === 0 && (
              <p className="text-sm text-muted-foreground">
                {t('fullHint', { count: game.waitlisted })}
              </p>
            )}
            <JoinButton
              gameId={game.id}
              label={joinLabel(game, t)}
              shareToken={shareToken}
              positions={openPositions}
            />
          </>
        )}
        {game.viewerRole === 'organiser' && !place && (
          <p className="text-sm text-muted-foreground">{t('organiserNotPlaying')}</p>
        )}
      </div>
    )
  } else if (place.state === 'confirmed') {
    body = (
      <div className="space-y-4">
        <Ticket game={game} place={place} now={now} locale={locale} t={t} tMatch={tMatch} />
        {place.amountDue > 0 && <Payment game={game} locale={locale} t={t} />}
        {!started && game.status !== 'cancelled' && !place.isOrganiser && (
          <LeaveButton gameId={game.id} label={t('actions.leave')} confirm={leaveConfirm(true)} />
        )}
      </div>
    )
  } else if (place.state === 'offered') {
    body = (
      <div className="space-y-3">
        <Ticket game={game} place={place} now={now} locale={locale} t={t} tMatch={tMatch} />
        <p className="font-semibold">{t('mine.offered')}</p>
        <p className="text-sm">
          {t('mine.offeredBy', { time: formatTime(place.offerExpiresAt!, locale) })}
        </p>
        <div className="flex flex-wrap gap-2">
          <ConfirmButton gameId={game.id} label={t('actions.confirm')} />
          <LeaveButton gameId={game.id} label={t('actions.pass')} confirm={leaveConfirm(true)} />
        </div>
      </div>
    )
  } else if (place.state === 'waitlisted') {
    body = (
      <div className="space-y-3">
        <Ticket game={game} place={place} now={now} locale={locale} t={t} tMatch={tMatch} />
        <p className="text-sm text-muted-foreground">{t('mine.waitlistedHint')}</p>
        <LeaveButton gameId={game.id} label={t('actions.leaveWaitlist')} confirm={null} />
      </div>
    )
  } else if (place.state === 'requested') {
    body = (
      <div className="space-y-3">
        <Ticket game={game} place={place} now={now} locale={locale} t={t} tMatch={tMatch} />
        <p className="font-semibold">{t('mine.requested')}</p>
        <LeaveButton gameId={game.id} label={t('actions.withdraw')} confirm={null} />
      </div>
    )
  } else {
    body = <p className="text-sm">{t('ended.no_show')}</p>
  }
  return (
    <Section id="my-place" title={t('myPlace')}>
      {body}
    </Section>
  )
}

/** What the player owes the organiser, paid directly to the organiser's own account. */
function Payment({ game, locale, t }: { game: GameView; locale: string; t: T }) {
  const p = game.myPlace!
  if (p.paidAt)
    return (
      <p className="flex items-center gap-2 text-sm">
        <Icon name="paid" className="text-success" />
        {t('paid', { amount: formatVnd(p.amountDue), time: formatDateTime(p.paidAt, locale) })}
      </p>
    )
  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-surface p-4 sm:flex-row sm:items-start">
      {p.vietQr && (
        <PaymentQr payload={p.vietQr} label={t('qrLabel', { amount: formatVnd(p.amountDue) })} />
      )}
      <div className="min-w-0 space-y-2 text-sm">
        <dl className="space-y-2">
          <div>
            <dt className={labelClass}>{t('pay.amount')}</dt>
            <dd className="font-heading text-2xl tabular-nums">{formatVnd(p.amountDue)}</dd>
          </div>
          {p.payee && (
            <div>
              <dt className={labelClass}>{t('pay.to')}</dt>
              <dd className="font-medium">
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
        <StatGrid label={t('boardLabel')}>
          <Stat label={t('state.confirmed')} value={`${game.taken}/${game.capacity}`} />
          <Stat label={t('state.waitlisted')} value={game.waitlisted} />
          <Stat label={t('boardRequests')} value={requests} />
          <Stat label={t('state.unpaid')} value={unpaid} />
        </StatGrid>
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

/** The people in the game. The organiser also sees requests, payments and people who left. */
function LineUp({ game, now, t, tMatch }: { game: GameView; now: Date; t: T; tMatch: TMatch }) {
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
  return (
    <Section
      id="line-up"
      title={t('lineUp')}
      aside={organiser && requests > 0 ? t('requests', { count: requests }) : undefined}
    >
      <ul className="space-y-1 rounded-2xl bg-surface p-2">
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
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {p.displayName}
                  {(p.isOrganiser || p.id === mine?.id) && (
                    <span className="ml-2 text-xs text-muted-foreground">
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
      </ul>
    </Section>
  )
}

/** The organiser's log of the game, newest first. */
function Log({ game, locale, t }: { game: GameView; locale: string; t: T }) {
  return (
    <Section id="log" title={t('log')}>
      <ol className="space-y-1.5 rounded-2xl bg-surface p-4 text-sm">
        {game.events.slice(0, 20).map((e) => (
          <li key={e.id} className="flex gap-3">
            <span className="w-32 shrink-0 tabular-nums text-muted-foreground">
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
