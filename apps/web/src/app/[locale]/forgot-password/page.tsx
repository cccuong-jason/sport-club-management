import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { AppProviders } from '@/components/providers/AppProviders'
import { AuthScreen } from '@/components/auth/AuthScreen'
import { AuthSetupNotice } from '@/components/auth/AuthSetupNotice'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkForgotPassword, FakeForgotPassword } from '@/components/account/forgot-password-hosts'
import { isClerkConfigured } from '@/lib/clerk-env'
import { keepReturnInside, withReturn } from '@/lib/server/return-path'
import { testAuthEnabled } from '@/lib/server/test-auth'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Account.reset')
  return { title: t('email.title'), robots: { index: false, follow: false } }
}

/** A forgotten password (ADR 0069), beside the banner of signing in. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ redirect_url?: string | string[] }>
}) {
  const { locale } = await params
  const back = await keepReturnInside(`/${locale}/forgot-password`, searchParams)
  const props = {
    target: back ?? `/${locale}/home`,
    signInHref: withReturn(`/${locale}/sign-in`, back),
  }
  return (
    // Here and not in a layout: a page with Clerk's hooks but without its provider would split the
    // chunk all pages share, and make each of them heavier.
    <AppProviders>
      <AuthScreen>
        <AccountTexts>
          {isClerkConfigured() ? (
            <ClerkForgotPassword {...props} />
          ) : testAuthEnabled() ? (
            <FakeForgotPassword {...props} />
          ) : (
            <AuthSetupNotice mode="forgot-password" />
          )}
        </AccountTexts>
      </AuthScreen>
    </AppProviders>
  )
}
