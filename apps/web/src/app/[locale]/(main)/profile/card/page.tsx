import type { CardSport } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { CardTexts } from '@/components/card/CardTexts'
import { CARD_DEPTH } from '@scm/contract'
import { LazyEditor } from '@/components/card/LazyEditor'
import { PageBar } from '@/components/profile/PageBar'
import { redirect } from '@/i18n/routing'
import { cardWords, loadOwnFace, ownFigure, photoAddress } from '@/lib/server/card'
import { loadOwnCard } from '@/lib/server/player'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { getLocale } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Card')
  return { title: t('edit') }
}

/** Design, colour and picture of the viewer's own card (ADR 0076). */
export default async function EditCardPage() {
  const session = await requireSession()
  const [t, locale, own, face, prefs, { main, sports }] = await Promise.all([
    getTranslations('Card'),
    getLocale(),
    loadOwnCard(session),
    loadOwnFace(session),
    loadPreferences(session),
    loadPlayerSports(session),
  ])
  if (!own || !face) return redirect({ href: '/profile', locale })
  const sport = main as CardSport
  const { card, say } = await cardWords({
    id: 'card',
    name: own.profile.displayName,
    sport,
    positions: sports.find((s) => s.sport === sport)?.positions ?? [],
    face,
    photoHref: photoAddress(face),
    figure: ownFigure(sport, prefs?.figure),
    matches: 0,
    what: '',
    rate: null,
    since: own.reputation.memberSince,
  })
  return (
    <div className="card-edit bleed">
      <PageBar title={t('edit')} back={{ href: '/profile', label: t('edits.back') }} />
      <CardTexts>
        <LazyEditor
          card={{ ...card, figure: ownFigure(sport, prefs?.figure) }}
          face={face}
          depths={CARD_DEPTH}
          say={say}
        />
      </CardTexts>
    </div>
  )
}
