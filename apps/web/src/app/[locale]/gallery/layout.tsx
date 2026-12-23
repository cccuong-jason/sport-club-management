import type { ReactNode } from 'react'
import { AppProviders } from '@/components/providers/AppProviders'

/** The gallery's cards join and accept like the app's, so it needs the app's providers. */
export default function Layout({ children }: { children: ReactNode }) {
  return <AppProviders>{children}</AppProviders>
}
