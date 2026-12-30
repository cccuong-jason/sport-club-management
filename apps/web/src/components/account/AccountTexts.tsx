import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import type { ReactNode } from 'react'

/** The words of the account screens, for their pages only: `AppProviders` leaves them out of all others. */
export async function AccountTexts({ children }: { children: ReactNode }) {
  const { Account, Actions } = await getMessages()
  return <NextIntlClientProvider messages={{ Account, Actions }}>{children}</NextIntlClientProvider>
}
