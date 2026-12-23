import type { CSSProperties, ReactNode } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import {
  compactSamples,
  galleryCaptain,
  gallerySections,
  nextMatchSamples,
} from '@/components/match/fixtures'
import { MatchGrid } from '@/components/match/MatchCard'
import { NextMatchHero } from '@/components/match/NextMatchHero'
import { Tag } from '@/components/match/Tag'
import { SportBand, SportHero, SportTile } from '@/components/sport-art/SportArt'
import { sportBar } from '@/lib/sport'
import { cn } from '@/lib/utils'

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

async function Panel({ dark, now }: { dark: boolean; now: Date }) {
  const [t, tSports, tGames, tMatch, tHome] = await Promise.all([
    getTranslations('Gallery'),
    getTranslations('Sports'),
    getTranslations('Games'),
    getTranslations('Match'),
    getTranslations('Home'),
  ])
  const grid = 'md:grid-cols-2 xl:grid-cols-3'
  return (
    <section
      aria-label={dark ? t('dark') : t('light')}
      className={cn('space-y-10 bg-background p-4 text-foreground lg:p-6', dark ? 'dark' : 'light')}
    >
      <h2 className="page-title">{dark ? t('dark') : t('light')}</h2>
      {gallerySections(now).map((s) => (
        <Block key={s.key} title={t(`sections.${s.key}`)}>
          <MatchGrid cards={s.cards} now={now} captain={galleryCaptain} className={grid} />
        </Block>
      ))}
      <Block title={t('sections.compact')}>
        <MatchGrid cards={compactSamples(now)} now={now} compact className={grid} />
      </Block>
      <Block title={t('sections.nextMatch')}>
        <div className="-mx-4 grid gap-4 lg:-mx-6">
          {nextMatchSamples(now).map((m, i) => (
            <NextMatchHero
              key={i}
              now={now}
              heading="h3"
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
          <button type="button" className="btn btn-ghost">
            {tHome('next.decline')}
          </button>
          <button type="button" className="chip" aria-pressed="true">
            {tHome('games.fits')}
          </button>
          <button type="button" className="chip" aria-pressed="false">
            {tSports('football')}
          </button>
        </div>
      </Block>
      <Block title={t('sections.sports')}>
        <div className="-mx-4 grid gap-4 lg:-mx-6">
          {SPORTS.map((sport) => (
            <SportHero key={sport} sport={sport} kick="20:00" aria-label={tSports(sport)}>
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
        <div className="grid gap-2">
          {SPORTS.map((sport) => (
            <SportBand key={sport} sport={sport}>
              <b className="text-lg font-semibold">{tSports(sport)}</b>
            </SportBand>
          ))}
        </div>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {SPORTS.map((sport) => (
            <li
              key={sport}
              style={sportBar(sport) as CSSProperties}
              className="cut-card caps flex h-12 items-center gap-2 px-3 text-sm"
            >
              <SportIcon sport={sport} className="size-4" />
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
      <Panel dark={false} now={now} />
      <Panel dark now={now} />
    </main>
  )
}
