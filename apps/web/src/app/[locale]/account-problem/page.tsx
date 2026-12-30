import '@/styles/account.css'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkProblemActions, FakeProblemActions } from '@/components/account/account-hosts'
import { AuthScreen } from '@/components/auth/AuthScreen'
import { AppProviders } from '@/components/providers/AppProviders'
import { isClerkConfigured } from '@/lib/clerk-env'
import { getSessionProblem } from '@/lib/server/session'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Account.problem')
  return { title: t('title'), robots: { index: false, follow: false } }
}

/** For somebody the identity provider knows and this app cannot let in (ADR 0069): why, and what to do. */
export default async function AccountProblemPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const problem = await getSessionProblem()
  if (!problem) redirect(`/${locale}/home`)
  const t = await getTranslations('Account.problem')
  const props = { retry: problem === 'deletionUnfinished', signInHref: `/${locale}/sign-in` }
  return (
    <AppProviders>
      <AuthScreen>
        <div className="account-step">
          <h1 className="account-title">{t(`${problem}.title`)}</h1>
          <p className="account-lead">{t(`${problem}.body`)}</p>
          <AccountTexts>
            {isClerkConfigured() ? (
              <ClerkProblemActions {...props} />
            ) : (
              <FakeProblemActions {...props} />
            )}
          </AccountTexts>
        </div>
      </AuthScreen>
    </AppProviders>
  )
}
