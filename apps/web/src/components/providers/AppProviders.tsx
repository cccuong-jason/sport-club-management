import type { ReactNode } from 'react'
import { ClerkProvider } from '@clerk/nextjs'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import '@/styles/toast.css'
import { Toaster } from '@/components/ui/sonner'
import { isClerkConfigured } from '@/lib/clerk-env'
import type { ClerkTexts } from '@/lib/server/clerk-texts'

/**
 * Client providers for signed-in and auth screens only. Public pages do not
 * load the auth SDK, the toaster or the translations' client runtime (DESIGN.md performance budgets).
 * `clerkTexts` is for a page with a Clerk form; the `Clerk` messages stay out of every page's own messages,
 * and so do the account screens' and the card's (`AccountTexts` and `CardTexts` hand those to the pages that show them).
 */
export async function AppProviders({
  children,
  clerkTexts,
}: {
  children: ReactNode
  clerkTexts?: ClerkTexts
}) {
  const messages = {
    ...(await getMessages()),
    Clerk: undefined,
    Account: undefined,
    Card: undefined,
  }
  const content = (
    <NextIntlClientProvider messages={messages}>
      {children}
      <Toaster />
    </NextIntlClientProvider>
  )
  return isClerkConfigured() ? (
    <ClerkProvider localization={clerkTexts}>{content}</ClerkProvider>
  ) : (
    content
  )
}
