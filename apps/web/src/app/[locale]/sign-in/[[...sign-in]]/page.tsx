import { SignIn } from '@clerk/nextjs'
import { AuthScreen } from '@/components/auth/AuthScreen'
import { CLERK_LOOK } from '@/components/auth/look'
import { AuthSetupNotice } from '@/components/auth/AuthSetupNotice'
import { isClerkConfigured } from '@/lib/clerk-env'
import { keepReturnInside } from '@/lib/server/return-path'

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ redirect_url?: string | string[] }>
}) {
  const { locale } = await params
  await keepReturnInside(`/${locale}/sign-in`, searchParams)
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
    </AuthScreen>
  )
}
