import { redirect } from 'next/navigation'
import { Clock } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { requireSession } from '@/lib/server/session'

export default async function PendingPage() {
  const session = await requireSession()
  if (session.ctx) redirect('/dashboard')
  const pending = session.memberships.filter((m) => m.status === 'pending_approval')
  if (pending.length === 0) redirect('/onboarding')
  const t = await getTranslations('Onboarding.pending')

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4 text-center">
      <div className="max-w-md space-y-4 rounded-2xl border bg-card p-8">
        <Clock className="mx-auto h-12 w-12 text-pitch-ink" aria-hidden />
        <h1 className="font-heading text-3xl uppercase">{t('title')}</h1>
        <p className="text-muted-foreground">
          {t('body', { clubs: pending.map((p) => p.clubName).join(', ') })}
        </p>
      </div>
    </main>
  )
}
