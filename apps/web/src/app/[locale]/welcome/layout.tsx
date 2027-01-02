import '@/styles/welcome.css'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AppProviders } from '@/components/providers/AppProviders'
import { RubberMotion } from '@/components/rubber/RubberMotion'

export const metadata: Metadata = { robots: { index: false, follow: false } }

/** The first questions (ADR 0064): a court of their own, without the app's bar. */
export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      <RubberMotion />
      {children}
    </AppProviders>
  )
}
