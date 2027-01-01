import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { EmptyState } from '@/components/layout/EmptyState'

/**
 * Something of the app that is gone or not the viewer's, inside the shell. A plain link: the
 * translated one would tie next-intl's client code to the player, and so to the landing page.
 */
export default async function NotFound() {
  const [t, locale] = await Promise.all([getTranslations('States.empty'), getLocale()])
  return (
    <EmptyState heading="h1" state="lost" title={t('lost')}>
      <Link href={`/${locale}/home`} className="state-btn">
        {t('home')}
      </Link>
    </EmptyState>
  )
}
