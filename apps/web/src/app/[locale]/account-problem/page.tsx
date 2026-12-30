import '@/styles/account.css'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkProblemActions, FakeProblemActions } from '@/components/account/delete-hosts'
import { Logo } from '@/components/brand/Logo'
import { ProfileTop } from '@/components/profile/ProfileTop'
import { AppProviders } from '@/components/providers/AppProviders'
import { Link } from '@/i18n/routing'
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
  const [t, tBrand] = await Promise.all([
    getTranslations('Account.problem'),
    getTranslations('Brand'),
  ])
  const props = { retry: problem === 'deletionUnfinished', signInHref: `/${locale}/sign-in` }
  return (
    <AppProviders>
      <main id="main" className="page">
        <ProfileTop sport="football" title={t(`${problem}.title`)} tabs={false} />
        <Link href="/" className="public-brand">
          <Logo name={tBrand('name')} />
        </Link>
        <div className="profile-body">
          <div className="account-step">
            <p>{t(`${problem}.body`)}</p>
            <AccountTexts>
              {isClerkConfigured() ? (
                <ClerkProblemActions {...props} />
              ) : (
                <FakeProblemActions {...props} />
              )}
            </AccountTexts>
          </div>
        </div>
      </main>
    </AppProviders>
  )
}
