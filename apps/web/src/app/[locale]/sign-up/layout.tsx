import type { ReactNode } from 'react'
import { AppProviders } from '@/components/providers/AppProviders'
import { clerkTexts } from '@/lib/server/clerk-texts'

export default async function Layout({ children }: { children: ReactNode }) {
  return <AppProviders clerkTexts={await clerkTexts()}>{children}</AppProviders>
}
