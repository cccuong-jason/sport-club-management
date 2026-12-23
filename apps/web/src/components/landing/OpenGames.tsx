import { getLocale, getTranslations } from 'next-intl/server'
import { connection } from 'next/server'
import { fromGame } from '@/components/match/data'
import { MatchGrid } from '@/components/match/MatchCard'
import { dayWord } from '@/lib/kickoff'
import { signUpHref } from '@/lib/landing'
import { loadLandingGames } from '@/lib/server/landing'

/** Real games with a place left, or nothing at all. */
export async function OpenGames() {
  await connection()
  const now = new Date()
  const [t, locale, games] = await Promise.all([
    getTranslations('Landing'),
    getLocale(),
    loadLandingGames(now),
  ])
  if (games.length === 0) return null
  const tonight = games.every((g) => dayWord(g.startsAt, now) === 'tonight')
  const title = t(tonight ? 'games.tonight' : 'games.soon')
  return (
    <section aria-labelledby="open-games">
      <h2 id="open-games" className="section-title mb-6">
        {title}
      </h2>
      <MatchGrid
        label={title}
        now={now}
        cards={games.map((g) => fromGame(g))}
        visitorHref={(href) => signUpHref(locale, href)}
      />
    </section>
  )
}
