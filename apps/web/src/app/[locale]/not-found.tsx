import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { Logo } from '@/components/brand/Logo'
import { EmptyState } from '@/components/layout/EmptyState'

/** An address that leads nowhere, for anyone: no session, no client code. */
export default async function NotFound() {
  const [t, tBrand, locale] = await Promise.all([
    getTranslations('States.empty'),
    getTranslations('Brand'),
    getLocale(),
  ])
  return (
    <main className="state-alone">
      <Logo name={tBrand('name')} />
      <EmptyState heading="h1" state="lost" title={t('lost')}>
        <Link href={`/${locale}`} className="state-btn">
          {t('home')}
        </Link>
      </EmptyState>
    </main>
  )
}
