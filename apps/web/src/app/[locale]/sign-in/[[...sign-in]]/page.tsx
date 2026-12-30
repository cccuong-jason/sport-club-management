import '@/styles/account.css'
import { SignIn } from '@clerk/nextjs'
import { getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { AuthScreen } from '@/components/auth/AuthScreen'
import { CLERK_LOOK } from '@/components/auth/look'
import { AuthSetupNotice } from '@/components/auth/AuthSetupNotice'
import { isClerkConfigured } from '@/lib/clerk-env'
import { keepReturnInside, withReturn } from '@/lib/server/return-path'

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ redirect_url?: string | string[] }>
}) {
  const { locale } = await params
  const [t, back] = await Promise.all([
    getTranslations('Account.reset'),
    keepReturnInside(`/${locale}/sign-in`, searchParams),
  ])
  return (
    <AuthScreen>
      {isClerkConfigured() ? (
        <SignIn
          appearance={CLERK_LOOK}
          fallbackRedirectUrl={`/${locale}/home`}
          signUpFallbackRedirectUrl={`/${locale}/welcome`}
        />
      ) : (
        <AuthSetupNotice mode="sign-in" />
      )}
      <p className="auth-forgot">
        <Link href={withReturn(`/${locale}/forgot-password`, back)}>{t('link')}</Link>
      </p>
    </AuthScreen>
  )
}
