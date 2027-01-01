import { getLocale, getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkAccountPanel, FakeAccountPanel, PushPanel } from '@/components/account/account-hosts'
import { PageBar } from '@/components/profile/PageBar'
import { isClerkConfigured } from '@/lib/clerk-env'
import { syncEmail } from '@/lib/server/account'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { pushPublicKey } from '@/lib/server/web-push'

export async function generateMetadata() {
  const t = await getTranslations('Account.page')
  return { title: t('title') }
}

/** The ways into the account (ADR 0069): email, password, Google, devices. */
export default async function AccountPage() {
  const session = await requireSession()
  // The address may have changed at the provider since the last visit. The page does not depend on it.
  const { taken } = await syncEmail(await getDb(), session).catch(() => ({ taken: false }))
  const [t, tl, tp, locale] = await Promise.all([
    getTranslations('Account.page'),
    getTranslations('Lead.account'),
    getTranslations('Profile.card'),
    getLocale(),
  ])
  const path = `/${locale}/profile/account`
  const pushKey = pushPublicKey()
  const props = {
    notice: taken && (
      <p role="alert" className="panel account-notice">
        {t('outOfStep')}
      </p>
    ),
    push: pushKey && <PushPanel pushKey={pushKey} />,
    path,
    signInHref: `/${locale}/sign-in?redirect_url=${encodeURIComponent(path)}`,
    forgotHref: `/${locale}/forgot-password?redirect_url=${encodeURIComponent(path)}`,
  }
  return (
    <>
      <PageBar
        title={t('title')}
        lead={tl('lead')}
        back={{ href: '/profile', label: tp('back') }}
      />
      <AccountTexts>
        {isClerkConfigured() ? <ClerkAccountPanel {...props} /> : <FakeAccountPanel {...props} />}
      </AccountTexts>
    </>
  )
}
