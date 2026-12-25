import type { ReactNode } from 'react'
import { ClerkProvider } from '@clerk/nextjs'
import { NextIntlClientProvider } from 'next-intl'
import '@/styles/toast.css'
import { Toaster } from '@/components/ui/sonner'
import { isClerkConfigured } from '@/lib/clerk-env'

/**
 * Client providers for signed-in and auth screens only. Public pages do not
 * load the auth SDK, the toaster or the translations' client runtime (DESIGN.md performance budgets).
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const content = (
    <NextIntlClientProvider>
      {children}
      <Toaster />
    </NextIntlClientProvider>
  )
  return isClerkConfigured() ? <ClerkProvider>{content}</ClerkProvider> : content
}
