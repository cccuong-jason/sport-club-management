import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { OpsNav } from '@/components/ops/OpsNav'
import { AppProviders } from '@/components/providers/AppProviders'
import { RubberMotion } from '@/components/rubber/RubberMotion'
import { Badge } from '@/components/ui/badge'
import { Link } from '@/i18n/routing'
import { getDb } from '@/lib/server/db'
import { reportWebEnv, requireStaff } from '@/lib/server/staff'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Ops')
  // Internal: never indexed.
  return { title: t('title'), robots: { index: false, follow: false } }
}

/** The internal ops portal (ADR 0044): staff only; everyone else gets a 404. */
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff('viewer')
  await reportWebEnv(await getDb())
  const t = await getTranslations('Ops')
  const tBrand = await getTranslations('Brand')
  return (
    <AppProviders>
      <RubberMotion />
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-10 border-b bg-background">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-2 px-4">
            <Link href="/ops" className="flex min-w-0 items-center gap-3 text-sm font-semibold">
              <Logo name={tBrand('name')} className="shrink-0" />
              <span className="truncate">{t('title')}</span>
            </Link>
            <div className="flex items-center gap-2 text-sm">
              <span className="hidden truncate text-muted-foreground sm:inline">
                {staff.session.name}
              </span>
              <Badge variant="secondary">{t(`roles.${staff.actor.role}`)}</Badge>
            </div>
          </div>
          <div className="mx-auto w-full max-w-7xl px-4">
            <OpsNav />
          </div>
        </header>
        <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 p-4 md:p-6">
          {children}
        </main>
      </div>
    </AppProviders>
  )
}
