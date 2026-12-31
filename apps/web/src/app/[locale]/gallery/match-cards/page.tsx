import type { CSSProperties, ReactNode } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { Countdown } from '@/components/home/Countdown'
import { Icon } from '@/components/icons/Icon'
import {
  compactSamples,
  courtSamples,
  galleryCaptain,
  gallerySections,
  nextMatchSamples,
} from '@/components/match/fixtures'
import { DateBlock, Dock, Panel, Segmented, Stage, StatRow } from '@/components/layout/parts'
import { MatchCourtCard, MatchGrid } from '@/components/match/MatchCard'
import { NextMatchHero } from '@/components/match/NextMatchHero'
import { Tag } from '@/components/match/Tag'
import { Player } from '@/components/brand/Player'
import { SportTile } from '@/components/sport-art/SportArt'
import { SportHero } from '@/components/sport-art/SportHero'
import { GameRow } from '@/components/play/GameRow'
import { Status } from '@/components/play/Status'
import { formatFullDate, formatTime } from '@/lib/format'
import { vnDayKey } from '@/lib/week'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { whenPhrase } from '@/lib/when'

import { GameParts } from './GameParts'
import { PlayParts } from './PlayParts'

/*
 * Component gallery for the owner's review (ADR 0051): every match card and state, the
 * next-match hero, tags, controls and sport bars, in a light and a dark panel. Typed fixtures
 * only, no data. It exists only where COMPONENT_GALLERY=true (local review and the e2e server);
 * everywhere else it is a 404.
 */

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { robots: { index: false, follow: false } }

const enabled = () => process.env.COMPONENT_GALLERY === 'true'

const SPORTS = [
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
  'other',
] as const

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="caps text-lg">{title}</h3>
      {children}
    </div>
  )
}

/** The shared parts of a page (components/layout/parts), as a page about one thing uses them. */
async function Parts({ now }: { now: Date }) {
  const [t, tLead, tShell, tSports, tHome, tMatch, locale] = await Promise.all([
    getTranslations('Gallery'),
    getTranslations('Lead'),
    getTranslations('Shell'),
    getTranslations('Sports'),
    getTranslations('Home'),
    getTranslations('Match'),
    getLocale(),
  ])
  const sheet = (days: number, state?: 'accepted' | 'past') => (
    <DateBlock
      date={new Date(now.getTime() + days * 86_400_000)}
      locale={locale}
      now={now}
      state={state}
    />
  )
  const views = (['gamesOpen', 'gamesMine', 'venues'] as const).map((id) => ({
    id,
    label: tShell(`tabs.${id}`),
    href: '#',
  }))
  return (
    <Block title={t('sections.parts')}>
      <div data-gallery="parts" className="-mx-4 lg:-mx-6">
        <Stage
          sport="football"
          day={<DateBlock large date={now} locale={locale} now={now} />}
          kick="07:00"
          line={formatFullDate(now, locale)}
          title={tSports('football')}
        />
        <div className="with-dock px-3 pb-3 lg:px-6">
          <div className="panels">
            <Panel
              title={t('parts.panel')}
              aside={<b className="panel-key">{tMatch('status.placesLeft', { count: 3 })}</b>}
            >
              <StatRow
                label={t('parts.stats')}
                stats={[
                  { label: tSports('football'), value: 7 },
                  { label: tSports('futsal'), value: 3 },
                  { label: tSports('tennis'), value: 12 },
                ]}
              />
            </Panel>
            <Panel tone="attention" title={t('parts.attention')} text={tLead('schedule.waiting')}>
              <div className="mt-3 flex items-center gap-4">
                {sheet(4)}
                {sheet(6, 'accepted')}
                <button type="button" className="btn btn-secondary flex-1">
                  {tHome('next.decline')}
                </button>
              </div>
              <div className="mt-3">
                <Segmented
                  on="attention"
                  label={t('parts.switch')}
                  options={views}
                  current="gamesOpen"
                />
              </div>
            </Panel>
            <Panel tone="past" title={t('parts.past')}>
              <div className="mt-3 flex items-center gap-4">
                {sheet(-2, 'past')}
                <p>{tMatch('status.cancelled')}</p>
              </div>
            </Panel>
            <Panel title={t('parts.field')} text={tLead('home.lead')}>
              <label className="mt-3 grid gap-1.5 font-semibold">
                {t('parts.field')}
                <input className="field" placeholder={tSports('football')} />
              </label>
            </Panel>
            <Panel title={t('parts.switch')}>
              <div className="mt-3">
                <Segmented label={t('parts.switch')} options={views} current="gamesMine" />
              </div>
            </Panel>
          </div>
          <Dock label={t('parts.dock')} fact={{ value: 7, label: t('parts.stats') }}>
            <button type="button" className="btn btn-primary">
              {tMatch('cta.join')}
            </button>
          </Dock>
        </div>
      </div>
    </Block>
  )
}

/** The game card on its court and the row of every list (components/play), then what answers to a hand. */
async function Play({ dark, now }: { dark: boolean; now: Date }) {
  const [t, tMatch, tSports, locale] = await Promise.all([
    getTranslations('Gallery.parts'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const cards = courtSamples(now)
  const rows = [
    { d: cards[0]!, status: <Status tone="ok">{tMatch('status.joined')}</Status> },
    {
      d: cards[1]!,
      status: (
        <Status tone="todo" icon="wallet">
          {tMatch('status.offered')}
        </Status>
      ),
    },
    { d: cards[2]!, status: <Status tone="wait">{tMatch('status.requested')}</Status> },
    { d: cards[3]!, off: true, status: <Status tone="off">{tMatch('status.cancelled')}</Status> },
  ]
  return (
    <>
      <Block title={t('court')}>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-gallery="court">
          {cards.map((d) => (
            <MatchCourtCard key={d.id} d={d} now={now} captain={galleryCaptain} />
          ))}
        </div>
      </Block>
      <Block title={t('alone')}>
        <div className="max-w-[24rem]">
          <MatchCourtCard d={cards[0]!} now={now} alone />
        </div>
      </Block>
      <Block title={t('row')}>
        <Panel className="max-w-[26rem]">
          <ul className="game-rows">
            {rows.map(({ d, off, status }) => (
              <GameRow
                key={d.id}
                sport={d.sport}
                sportName={tSports(d.sport as Parameters<typeof tSports>[0])}
                time={formatTime(d.startsAt, locale)}
                title={d.hostName}
                kind={tMatch(`formats.${d.format}`)}
                place={d.venue.name}
                off={off}
                status={status}
              />
            ))}
          </ul>
        </Panel>
      </Block>
      <GameParts now={now} />
      <PlayParts id={dark ? 'dark' : 'light'} today={vnDayKey(now)} />
    </>
  )
}

async function Theme({ dark, now }: { dark: boolean; now: Date }) {
  const [t, tSports, tGames, tMatch, tHome, tDetail, tLeadHome, locale] = await Promise.all([
    getTranslations('Gallery'),
    getTranslations('Sports'),
    getTranslations('Games'),
    getTranslations('Match'),
    getTranslations('Home'),
    getTranslations('GameDetail'),
    getTranslations('Lead.home'),
    getLocale(),
  ])
  return (
    <section
      aria-label={dark ? t('dark') : t('light')}
      className={cn('space-y-10 bg-background p-4 text-foreground lg:p-6', dark ? 'dark' : 'light')}
    >
      <h2 className="page-title">{dark ? t('dark') : t('light')}</h2>
      <Parts now={now} />
      <Play dark={dark} now={now} />
      {gallerySections(now).map((s) => (
        <Block key={s.key} title={t(`sections.${s.key}`)}>
          <MatchGrid cards={s.cards} now={now} captain={galleryCaptain} />
        </Block>
      ))}
      <Block title={t('sections.compact')}>
        <MatchGrid cards={compactSamples(now)} now={now} compact />
      </Block>
      <Block title={t('sections.nextMatch')}>
        <div className="-mx-4 grid gap-4 lg:-mx-6">
          {nextMatchSamples(now).map((m, i) => (
            <NextMatchHero
              key={i}
              now={now}
              until={<Countdown to={m.startsAt.toISOString()} now={now.toISOString()} />}
              lead={tLeadHome('lead', { name: 'Lan', when: whenPhrase(m.startsAt, locale, now) })}
              m={{
                ...m,
                statusLabel:
                  m.kind === 'match' ? tGames('matchStatus.confirmed') : tMatch('status.joined'),
              }}
            />
          ))}
        </div>
      </Block>
      <Block title={t('sections.narrow')}>
        <div data-gallery="narrow" className="max-w-[20rem]">
          <MatchGrid
            cards={gallerySections(now)
              .flatMap((s) => s.cards)
              .filter((c) => ['pp-badminton', 'tm-long'].includes(c.id))}
            now={now}
            captain={galleryCaptain}
          />
        </div>
      </Block>
      <Block title={t('sections.tags')}>
        <ul className="flex flex-wrap gap-2 bg-surface p-4">
          <li>
            <Tag tone="ok">{tMatch('status.placesLeft', { count: 2 })}</Tag>
          </li>
          <li>
            <Tag tone="warn" dot>
              {tMatch('status.closingGame', {
                time: tMatch('duration.hoursMinutes', { hours: 1, minutes: '20' }),
              })}
            </Tag>
          </li>
          <li>
            <Tag tone="bad">{tMatch('status.cancelled')}</Tag>
          </li>
          <li>
            <Tag tone="mute">{tMatch('status.full')}</Tag>
          </li>
        </ul>
      </Block>
      <Block title={t('sections.controls')}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary">
            {tMatch('cta.join')}
          </button>
          <button type="button" className="btn btn-secondary">
            {tHome('next.directions')}
          </button>
          <button type="button" className="btn btn-quiet">
            {tHome('next.decline')}
          </button>
          <button type="button" className="btn btn-danger">
            {tDetail('actions.cancel')}
          </button>
          <button type="button" className="chip" aria-pressed="true">
            {tSports('futsal')}
          </button>
          <button type="button" className="chip" aria-pressed="false">
            {tSports('football')}
          </button>
        </div>
      </Block>
      <Block title={t('sections.sports')}>
        <div className="-mx-4 grid gap-4 lg:-mx-6">
          {SPORTS.map((sport, i) => (
            <SportHero
              key={sport}
              sport={sport}
              kick="20:00"
              figures={<Player sport={sport} worn={i % 2 === 0} />}
              aria-label={tSports(sport)}
            >
              <h4 className="hero-title">{tSports(sport)}</h4>
            </SportHero>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-9">
          {SPORTS.map((sport) => (
            <SportTile key={sport} sport={sport}>
              {tSports(sport)}
            </SportTile>
          ))}
        </div>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {SPORTS.map((sport) => (
            <li
              key={sport}
              style={sportBar(sport) as CSSProperties}
              className="cut-card caps flex h-12 items-center gap-2 px-3 text-sm"
            >
              <Icon name="ball" className="size-4" />
              {tSports(sport)}
            </li>
          ))}
        </ul>
      </Block>
    </section>
  )
}

export default async function MatchCardGalleryPage() {
  if (!enabled()) notFound()
  const t = await getTranslations('Gallery')
  // A fixed clock would freeze the time left; the gallery shows it as of now.
  const now = new Date()
  return (
    <main id="main" className="min-h-screen bg-background">
      <header className="space-y-1 p-4 lg:p-6">
        <h1 className="page-title">{t('title')}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>
      <Theme dark={false} now={now} />
      <Theme dark now={now} />
    </main>
  )
}
