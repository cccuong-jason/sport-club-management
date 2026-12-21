import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { GlyphIcon, Icon, SportIcon, type Glyph } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { Badge, NightBadge, type BadgeTone, type Sticker } from '@/components/match/Badge'
import { COURT_KINDS, Court } from '@/components/match/Court'
import {
  compactSamples,
  edgeSamples,
  gallerySections,
  narrowSamples,
  nextMatchSample,
} from '@/components/match/fixtures'
import { MatchGrid, MatchRail } from '@/components/match/MatchCard'
import { NextMatchCard } from '@/components/match/NextMatchCard'
import { sportColours } from '@/lib/sport'
import { SHOW_DEPOSIT } from '@/lib/features'
import { cn } from '@/lib/utils'

/*
 * Component gallery for the owner's review (ADR 0051): every match-card variant, sport and state,
 * the badge set, the icons and the courts, in a light and a dark panel. Typed fixtures only, no
 * data. Gated: it exists only where COMPONENT_GALLERY=true (local review and the e2e server);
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
]
const GLYPHS: Glyph[] = ['personStanding', 'personRacket', 'personKicking', 'futsalBall', 'paddle']
const COURT_SPORT: Record<(typeof COURT_KINDS)[number], string> = {
  football_11: 'football',
  football_7: 'football',
  football_5: 'football',
  futsal: 'futsal',
  volleyball: 'volleyball',
  basketball: 'basketball',
  badminton: 'badminton',
  pickleball: 'pickleball',
  tennis: 'tennis',
  table_tennis: 'table_tennis',
}

async function BadgeSet() {
  const [t, tVenue, tGames, tTrust] = await Promise.all([
    getTranslations('Match.badges'),
    getTranslations('Venues.status'),
    getTranslations('Games.countdown'),
    getTranslations('Match.venueTrust'),
  ])
  type Item = [BadgeTone, MaterialSymbol | undefined, string, Sticker?]
  // The card's one status, in its priority order (MatchCard statusOf).
  const statuses: Item[] = [
    ['bad', 'cancel', t('cancelled')],
    ['mute', 'check_circle', t('full')],
    ['mute', 'pending', t('waitlist')],
    ['ok', 'lock', t('locked')],
    ['hot', 'bolt', t('closingSoon'), 'sun'],
    ['gold', 'groups', t('missing', { count: 2 }), 'mint'],
    ['warn', 'groups', t('missing', { count: 4 })],
    ['info', undefined, t('new'), 'paper'],
  ]
  const marks: [string, MaterialSymbol, string][] = [
    ['text-glow-ok', 'verified', tTrust('verified')],
    ['text-night-muted', 'done_all', tTrust('multiSource')],
    ['text-glow-warn', 'warning', tTrust('possiblyClosed')],
  ]
  const groups: { key: string; items: Item[] }[] = [
    {
      key: 'trust',
      items: [
        ['ok', 'verified', tVenue('verified')],
        ['ok', 'verified', tVenue('owner_claimed')],
        ['mute', 'done_all', tVenue('multi_source')],
        ['warn', 'warning', tVenue('possibly_closed')],
        ['ok', 'verified_user', t('reliability', { percent: 96 })],
        ['gold', 'workspace_premium', t('longStanding')],
        ...(SHOW_DEPOSIT ? [['ok', 'paid', t('depositPaid')] as Item] : []),
      ],
    },
    {
      key: 'places',
      items: [
        ['warn', 'groups', t('placesLeft', { count: 3 })],
        ['warn', 'groups', t('placesLeft', { count: 2 }), 'mint'],
        ['gold', 'hourglass_top', t('almostFull', { count: 1 }), 'mint'],
        ['mute', 'check_circle', t('full')],
        ['mute', 'pending', t('waitlist')],
        ['ok', 'lock', t('locked')],
        ['bad', 'cancel', t('cancelled')],
      ],
    },
    {
      key: 'time',
      items: [
        ['hot', 'bolt', tGames('hours', { count: 2 }), 'sun'],
        ['fit', 'nightlight', tGames('tonight')],
        ['fit', 'event', tGames('tomorrow')],
        ['mute', 'schedule', tGames('days', { count: 5 })],
        ['info', undefined, t('new'), 'paper'],
      ],
    },
    {
      key: 'fit',
      items: [
        ['fit', 'how_to_reg', t('fits')],
        ['fit', 'star', t('beginners')],
        ['info', 'swap_horiz', t('rotating')],
      ],
    },
    {
      key: 'people',
      items: [
        ['mute', 'man', t('gender.men')],
        ['mute', 'woman', t('gender.women')],
        ['mute', 'wc', t('gender.mixed')],
        ['mute', 'call_split', t('split.split_even')],
        ['mute', 'payments', t('split.host_pays')],
        ['mute', 'payments', t('split.guest_pays')],
        ['mute', 'payments', t('split.custom')],
        ['mute', 'confirmation_number', t('split.per_person')],
      ],
    },
    {
      key: 'amenities',
      items: [
        ['mute', 'roofing', t('amenities.roof')],
        ['mute', 'local_parking', t('amenities.parking')],
        ['mute', 'shower', t('amenities.shower')],
        ['mute', 'apparel', t('amenities.bibs')],
        ['mute', 'water_full', t('amenities.water')],
      ],
    },
  ]
  const tg = await getTranslations('Gallery.badgeGroups')
  const tGallery = await getTranslations('Gallery')
  return (
    <div className="space-y-4">
      {/* On a match card: one status at most, and a trust mark after the venue name. */}
      <div className="fl-card grid gap-4 p-4 sm:grid-cols-2">
        <p className="fl-caps text-xs sm:col-span-2">{tGallery('onCard')}</p>
        <div>
          <h4 className="fl-caps mb-2 text-[0.6875rem] text-night-muted">{tg('status')}</h4>
          <ol className="flex flex-wrap gap-2 p-0.5">
            {statuses.map(([tone, icon, label, sticker], i) => (
              <li key={i}>
                <NightBadge tone={tone} icon={icon} sticker={sticker} pulse={sticker === 'sun'}>
                  {label}
                </NightBadge>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h4 className="fl-caps mb-2 text-[0.6875rem] text-night-muted">{tg('marks')}</h4>
          <ul className="space-y-1.5 text-[0.8125rem]">
            {marks.map(([colour, icon, label]) => (
              <li key={icon} className="flex items-center gap-1.5">
                <Icon name={icon} className={cn('size-4', colour)} />
                {label}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {/* On the page (agenda rows, lists): tinted tones that follow the theme. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] sm:col-span-2 xl:col-span-3">
          {tGallery('onPage')}
        </p>
        {groups.map((g) => (
          <div key={g.key}>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {tg(g.key as Parameters<typeof tg>[0])}
            </h4>
            <ul className="flex flex-wrap gap-1.5">
              {g.items.map(([tone, icon, label], i) => (
                <li key={i}>
                  <Badge tone={tone} icon={icon}>
                    {label}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

async function Panel({ dark, now }: { dark: boolean; now: Date }) {
  const [t, tSports, tGames] = await Promise.all([
    getTranslations('Gallery'),
    getTranslations('Sports'),
    getTranslations('Games'),
  ])
  const sections = gallerySections(now)
  const label = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id
  return (
    <section
      aria-label={dark ? t('dark') : t('light')}
      className={cn('space-y-10 bg-background p-4 text-foreground lg:p-6', dark ? 'dark' : 'light')}
    >
      <div className="space-y-1">
        <h2 className="font-heading text-2xl uppercase">{dark ? t('dark') : t('light')}</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">{t('surfaceNote')}</p>
      </div>
      {sections.map((s) => (
        <div key={s.key} className="space-y-3">
          <h3 className="text-lg font-semibold">
            {t(`sections.${s.key}` as Parameters<typeof t>[0])}
          </h3>
          <MatchGrid cards={s.cards} now={now} className="md:grid-cols-2 2xl:grid-cols-3" />
        </div>
      ))}
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.nextMatch')}</h3>
        <div className="max-w-4xl">
          <NextMatchCard
            m={{ ...nextMatchSample(now), statusLabel: tGames('matchStatus.confirmed') }}
            now={now}
          />
        </div>
      </div>
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.compact')}</h3>
        <div className="max-w-4xl">
          <MatchRail cards={compactSamples(now)} now={now} label={t('sections.compact')} />
        </div>
      </div>
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.narrow')}</h3>
        <p className="max-w-2xl text-sm text-muted-foreground">{t('narrowNote')}</p>
        <div data-gallery="narrow">
          <MatchGrid cards={narrowSamples(now)} now={now} className="max-w-[26rem]" />
        </div>
        {/* Exactly 28rem: the first width of the wide layout, where the stage is tightest. */}
        <div data-gallery="edge">
          <MatchGrid cards={edgeSamples(now)} now={now} className="max-w-[28rem]" />
        </div>
      </div>
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.badges')}</h3>
        <BadgeSet />
      </div>
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.icons')}</h3>
        <ul className="flex flex-wrap gap-2">
          {SPORTS.map((sport) => (
            <li
              key={sport}
              className={cn(
                'inline-flex h-9 items-center gap-2 rounded px-3 text-sm font-semibold text-family-foreground',
                sportColours(sport).strip,
              )}
            >
              <SportIcon sport={sport} className="size-5" />
              {label(sport)}
            </li>
          ))}
        </ul>
        <ul className="flex flex-wrap gap-3 text-foreground" aria-label={t('glyphs')}>
          {GLYPHS.map((g) => (
            <li key={g} className="flex gap-1 rounded border p-2">
              <GlyphIcon name={g} className="size-8" />
              <GlyphIcon name={g} outline className="size-8 text-muted-foreground" />
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{t('sections.courts')}</h3>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {COURT_KINDS.map((k) => {
            const c = sportColours(COURT_SPORT[k])
            return (
              <li key={k} className={cn('rounded p-2', c.deep)}>
                <Court kind={k} className={cn('h-24 w-full', c.court)} />
                <p className="mt-1 text-center text-xs font-semibold text-family-foreground">
                  {t(`courts.${k}` as Parameters<typeof t>[0])}
                </p>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

export default async function MatchCardGalleryPage() {
  if (!enabled()) notFound()
  const t = await getTranslations('Gallery')
  // A fixed clock would freeze the countdowns; the gallery shows them as of now.
  const now = new Date()
  return (
    <main id="main" className="min-h-screen bg-background">
      <header className="space-y-1 border-b p-4 lg:p-6">
        <h1 className="font-heading text-3xl uppercase">{t('title')}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>
      <div className="grid min-[1800px]:grid-cols-2">
        <Panel dark={false} now={now} />
        <Panel dark now={now} />
      </div>
    </main>
  )
}
