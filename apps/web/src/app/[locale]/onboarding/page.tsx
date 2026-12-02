import { redirect } from 'next/navigation'
import { requireSession } from '@/lib/server/session'
import { OnboardingOptions } from './OnboardingOptions'

export default async function OnboardingPage() {
  const session = await requireSession()
  const hasActive = session.memberships.some((m) => m.status === 'active')
  const pending = session.memberships.some((m) => m.status === 'pending_approval')
  if (!hasActive && pending) redirect('/onboarding/pending')

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-3xl space-y-6 text-center">
        <h1 className="font-heading text-4xl uppercase sm:text-5xl">Chào mừng</h1>
        <p className="mx-auto max-w-xl text-muted-foreground">
          Bạn tham gia với vai trò nào? Có thể tạo hoặc tham gia thêm CLB khác sau.
        </p>
        <OnboardingOptions />
      </div>
    </main>
  )
}
