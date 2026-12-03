import type { ReactNode } from 'react'
import { ClerkProvider } from '@clerk/nextjs'
import { Toaster } from '@/components/ui/sonner'
import { isClerkConfigured } from '@/lib/clerk-env'

/**
 * Client providers for signed-in and auth screens only. Public pages do not
 * load the auth SDK or the toaster (DESIGN.md performance budgets).
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const content = (
    <>
      {children}
      <Toaster />
    </>
  )
  return isClerkConfigured() ? <ClerkProvider>{content}</ClerkProvider> : content
}
