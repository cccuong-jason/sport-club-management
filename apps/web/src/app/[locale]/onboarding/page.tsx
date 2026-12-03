import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { requireSession } from '@/lib/server/session'
import { OnboardingOptions } from './OnboardingOptions'

export default async function OnboardingPage() {
  const session = await requireSession()
  const hasActive = session.memberships.some((m) => m.status === 'active')
  const pending = session.memberships.some((m) => m.status === 'pending_approval')
  if (!hasActive && pending) redirect('/onboarding/pending')
  const t = await getTranslations('Onboarding')

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-3xl space-y-6 text-center">
        <h1 className="font-heading text-4xl uppercase sm:text-5xl">{t('title')}</h1>
        <p className="mx-auto max-w-xl text-muted-foreground">{t('intro')}</p>
        <OnboardingOptions />
      </div>
    </main>
  )
}
