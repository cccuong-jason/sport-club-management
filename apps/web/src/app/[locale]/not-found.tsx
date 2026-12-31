import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { Logo } from '@/components/brand/Logo'
import { Lost } from '@/components/brand/Lost'

/** An address that leads nowhere, for anyone: no session, no client code. */
export default async function NotFound() {
  const [t, tBrand, locale] = await Promise.all([
    getTranslations('States.notFound'),
    getTranslations('Brand'),
    getLocale(),
  ])
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-3">
      <Logo name={tBrand('name')} className="h-12" />
      <Lost title={t('title')} body={t('body')}>
        <Link href={`/${locale}`} className="btn btn-primary">
          {t('home')}
        </Link>
      </Lost>
    </main>
  )
}
