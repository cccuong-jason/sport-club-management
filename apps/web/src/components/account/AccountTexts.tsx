import { ClerkProvider } from '@clerk/nextjs'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import type { ReactNode } from 'react'
import { isClerkConfigured } from '@/lib/clerk-env'

/**
 * Around the account screens, on their pages only: their words, which `AppProviders` leaves out of all other pages.
 *
 * Clerk's provider is named here a second time on purpose. The inner one only hands its children on, but a page
 * with Clerk's hooks and without its provider would split the chunk all pages share, and make each of them
 * heavier (0.6 KB, `pnpm size`).
 */
export async function AccountTexts({ children }: { children: ReactNode }) {
  const { Account, Actions, Brand, Lead, Notifications } = await getMessages()
  const content = (
    <NextIntlClientProvider
      messages={{
        Account,
        Actions,
        Brand,
        Lead: { account: Lead.account },
        Notifications: { push: Notifications.push },
      }}
    >
      {children}
    </NextIntlClientProvider>
  )
  return isClerkConfigured() ? <ClerkProvider>{content}</ClerkProvider> : content
}
