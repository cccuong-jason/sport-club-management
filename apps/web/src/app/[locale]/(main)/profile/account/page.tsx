import { getLocale, getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkAccountPanel, FakeAccountPanel } from '@/components/account/account-hosts'
import { PageHeader } from '@/components/layout/page'
import { isClerkConfigured } from '@/lib/clerk-env'
import { syncEmail } from '@/lib/server/account'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Account.page')
  return { title: t('title') }
}

/** The ways into the account (ADR 0069): email, password, Google, devices. */
export default async function AccountPage() {
  const session = await requireSession()
  // The address may have changed at the provider since the last visit. The page does not depend on it.
  const { taken } = await syncEmail(await getDb(), session).catch(() => ({ taken: false }))
  const [t, locale] = await Promise.all([getTranslations('Account.page'), getLocale()])
  const path = `/${locale}/profile/account`
  const props = {
    path,
    signInHref: `/${locale}/sign-in?redirect_url=${encodeURIComponent(path)}`,
    forgotHref: `/${locale}/forgot-password?redirect_url=${encodeURIComponent(path)}`,
  }
  return (
    <div className="w-full max-w-3xl space-y-8">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {taken && (
        <p role="alert" className="max-w-prose font-medium text-danger">
          {t('outOfStep')}
        </p>
      )}
      <AccountTexts>
        {isClerkConfigured() ? <ClerkAccountPanel {...props} /> : <FakeAccountPanel {...props} />}
      </AccountTexts>
    </div>
  )
}
