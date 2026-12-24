import { getTranslations } from 'next-intl/server'
import { Lost } from '@/components/brand/Lost'
import { Link } from '@/i18n/routing'

/** Something of the app that is gone or not the viewer's, inside the shell. */
export default async function NotFound() {
  const t = await getTranslations('States.notFound')
  return (
    <Lost title={t('title')} body={t('body')}>
      <Link href="/home" className="btn btn-primary">
        {t('home')}
      </Link>
      <Link href="/games" className="btn btn-secondary">
        {t('games')}
      </Link>
    </Lost>
  )
}
