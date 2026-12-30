import { NextIntlClientProvider } from 'next-intl'
import { getMessages } from 'next-intl/server'
import type { ReactNode } from 'react'

/** The card's client texts, only on the pages that need them (AppProviders leaves them out). */
export async function CardTexts({ children }: { children: ReactNode }) {
  const { Card, Actions } = await getMessages()
  return <NextIntlClientProvider messages={{ Card, Actions }}>{children}</NextIntlClientProvider>
}
