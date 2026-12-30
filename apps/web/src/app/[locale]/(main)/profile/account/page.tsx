import { getLocale, getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkAccountPanel, FakeAccountPanel } from '@/components/account/account-hosts'
import { isClerkConfigured } from '@/lib/clerk-env'
import { syncEmail } from '@/lib/server/account'
import { getDb } from '@/lib/server/db'
import { loadPlayerSports } from '@/lib/server/player-sports'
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
  const [t, locale, { main }] = await Promise.all([
    getTranslations('Account.page'),
    getLocale(),
    loadPlayerSports(session),
  ])
  const path = `/${locale}/profile/account`
  const props = {
    name: session.name,
    sport: main,
    notice: taken && (
      <p role="alert" className="account-notice">
        {t('outOfStep')}
      </p>
    ),
    path,
    signInHref: `/${locale}/sign-in?redirect_url=${encodeURIComponent(path)}`,
    forgotHref: `/${locale}/forgot-password?redirect_url=${encodeURIComponent(path)}`,
  }
  return (
    <AccountTexts>
      {isClerkConfigured() ? <ClerkAccountPanel {...props} /> : <FakeAccountPanel {...props} />}
    </AccountTexts>
  )
}
