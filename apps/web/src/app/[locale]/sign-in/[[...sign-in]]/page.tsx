import { SignIn } from '@clerk/nextjs'
import { AuthScreen } from '@/components/auth/AuthScreen'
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
  await keepReturnInside(`/${(await params).locale}/sign-in`, searchParams)
  return (
    <AuthScreen>{isClerkConfigured() ? <SignIn /> : <AuthSetupNotice mode="sign-in" />}</AuthScreen>
  )
}
