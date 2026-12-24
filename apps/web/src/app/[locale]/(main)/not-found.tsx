import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { Lost } from '@/components/brand/Lost'

/**
 * Something of the app that is gone or not the viewer's, inside the shell. Plain links: the
 * translated ones would tie next-intl's client code to the player, and so to the landing page.
 */
export default async function NotFound() {
  const [t, locale] = await Promise.all([getTranslations('States.notFound'), getLocale()])
  return (
    <Lost title={t('title')} body={t('body')}>
      <Link href={`/${locale}/home`} className="btn btn-primary">
        {t('home')}
      </Link>
      <Link href={`/${locale}/games`} className="btn btn-secondary">
        {t('games')}
      </Link>
    </Lost>
  )
}
