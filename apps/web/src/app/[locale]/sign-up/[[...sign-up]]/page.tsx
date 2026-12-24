import { SignUp } from '@clerk/nextjs'
import { AuthScreen } from '@/components/auth/AuthScreen'
import { AuthSetupNotice } from '@/components/auth/AuthSetupNotice'
import { isClerkConfigured } from '@/lib/clerk-env'

export default function Page() {
  return (
    <AuthScreen>{isClerkConfigured() ? <SignUp /> : <AuthSetupNotice mode="sign-up" />}</AuthScreen>
  )
}
