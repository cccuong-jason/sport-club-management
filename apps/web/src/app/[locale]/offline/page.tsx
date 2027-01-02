import { getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { EmptyState } from '@/components/layout/EmptyState'

export const metadata = { robots: { index: false } }

/**
 * What the service worker (public/sw.js) shows in the place of a page that cannot be fetched. It keeps this page with its
 * styles, its picture and its typeface and no script, so the button is a link to the address that failed.
 */
export default async function OfflinePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const [t, tBrand] = await Promise.all([
    getTranslations({ locale, namespace: 'States.empty' }),
    getTranslations({ locale, namespace: 'Brand' }),
  ])
  return (
    <main className="state-alone">
      <Logo name={tBrand('name')} />
      <EmptyState heading="h1" state="offline" title={t('offline')}>
        <a href="" className="state-btn">
          {t('retry')}
        </a>
      </EmptyState>
    </main>
  )
}
