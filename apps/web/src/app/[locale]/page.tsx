import { auth } from '@clerk/nextjs/server'
import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { OpenGames } from '@/components/landing/OpenGames'
import { lookOf } from '@/components/brand/look'
import { Player } from '@/components/brand/Player'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { SportHero } from '@/components/sport-art/SportHero'
import { isClerkConfigured } from '@/lib/clerk-env'
import { signUpHref } from '@/lib/landing'

const SPORTS = [
  'football',
  'badminton',
  'pickleball',
  'basketball',
  'tennis',
  'volleyball',
  'futsal',
  'table_tennis',
] as const

/** The hero's line, left to right: the kit in front is the one nobody wears yet. */
const LINE_UP = [
  { sport: 'basketball', worn: true },
  { sport: 'badminton', worn: true },
  { sport: 'football', worn: false },
  { sport: 'volleyball', worn: true },
  { sport: 'pickleball', worn: true },
] as const

const STEPS = ['find', 'join', 'play'] as const

/** The public landing page, for players: find a game near you and join it. */
export default async function LandingPage() {
  const { userId } = isClerkConfigured() ? await auth() : { userId: null }
  if (userId) redirect('/home')
  const [t, tSports, locale] = await Promise.all([
    getTranslations('Landing'),
    getTranslations('Sports'),
    getLocale(),
  ])

  return (
    <div className="flex min-h-screen flex-col">
      <LandingHeader />
      <main className="page">
        <SportHero
          sport="football"
          className="hero-land"
          aria-labelledby="landing-title"
          figures={LINE_UP.map(({ sport, worn }, i) => (
            <Player
              key={sport}
              sport={sport}
              worn={worn}
              look={lookOf(i)}
              shift={0.5 + i * 0.35}
              className={worn ? undefined : 'hero-empty'}
            />
          ))}
        >
          <h1 id="landing-title" className="hero-title">
            {t('hero.title')}
          </h1>
          <p className="hero-line">{t('hero.line')}</p>
          <div className="hero-actions">
            <Link href={signUpHref(locale, '/games')} className="btn btn-light">
              {t('hero.find')}
            </Link>
            <Link href={signUpHref(locale, '/games/new')} className="btn btn-scrim">
              {t('hero.open')}
            </Link>
          </div>
        </SportHero>

        <div className="space-y-14 pt-11">
          <section aria-labelledby="sports">
            <h2 id="sports" className="section-title mb-3">
              {t('sports')}
            </h2>
            <ul className="sport-picks">
              {SPORTS.map((id) => (
                <li key={id}>
                  <Link
                    href={signUpHref(locale, `/games?sport=${id}`)}
                    style={sportStyle(id)}
                    className="sport-pick"
                  >
                    <SportBall sport={id} size={112} />
                    {tSports(id)}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <div className="grid gap-x-9 gap-y-7 md:grid-cols-3">
            {STEPS.map((step) => (
              <section key={step} aria-labelledby={`step-${step}`}>
                <h2 id={`step-${step}`} className="section-title">
                  {t(`steps.${step}.title`)}
                </h2>
                <p className="mt-2 max-w-[26em] text-base text-muted-foreground">
                  {t(`steps.${step}.body`)}
                </p>
              </section>
            ))}
          </div>

          <Suspense fallback={null}>
            <OpenGames />
          </Suspense>

          <section
            aria-labelledby="for-teams"
            className="flex flex-wrap items-center justify-between gap-x-10 gap-y-5 rounded-card bg-surface p-6 sm:p-9"
          >
            <div>
              <h2 id="for-teams" className="section-title">
                {t('teams.title')}
              </h2>
              <p className="mt-2 max-w-[36em] text-base text-muted-foreground">{t('teams.body')}</p>
            </div>
            <Link href={signUpHref(locale, '/onboarding')} className="btn btn-primary">
              {t('teams.cta')}
            </Link>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  )
}
