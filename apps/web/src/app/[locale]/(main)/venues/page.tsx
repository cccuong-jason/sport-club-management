import { DISCOVERY_LIMITS } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { VenueFinder } from '@/components/venues/VenueFinder'
import { redirect } from '@/i18n/routing'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Venues')
  return { title: t('title') }
}

/**
 * Venues near the player (ADR 0027 search), with each venue's trust status. The address holds the
 * name searched for and nothing else: a position in an old link is dropped unread (ADR 0062).
 */
export default async function VenuesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireSession()
  const sp = await searchParams
  const q = (typeof sp.q === 'string' ? sp.q : '').trim().slice(0, DISCOVERY_LIMITS.queryMaxLength)
  if ('lat' in sp || 'lng' in sp) {
    redirect({ href: { pathname: '/venues', query: q ? { q } : {} }, locale: await getLocale() })
  }
  const t = await getTranslations('Venues')
  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
        <p className="lead">{t('lead')}</p>
      </div>
      <VenueFinder q={q} locating={<Art scene="locating" />} nothing={<Art scene="noGames" />} />
    </div>
  )
}
