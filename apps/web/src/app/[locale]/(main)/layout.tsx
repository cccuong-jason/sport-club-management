import { getTranslations } from 'next-intl/server'
import { AppSidebar } from '@/components/app-sidebar'
import { AppProviders } from '@/components/providers/AppProviders'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import { Separator } from '@/components/ui/separator'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { isClerkConfigured } from '@/lib/clerk-env'
import { requireClub } from '@/lib/server/session'

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const { session, ctx } = await requireClub()
  const t = await getTranslations('Shell')

  return (
    <AppProviders>
      <SidebarProvider>
        <AppSidebar
          activeClubId={ctx.clubId}
          isAdmin={ctx.role === 'admin'}
          memberships={session.memberships}
          user={{ name: session.name, email: session.email, photoUrl: session.photoUrl }}
          authMode={isClerkConfigured() ? 'clerk' : 'test'}
        />
        <SidebarInset>
          <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between border-b bg-background px-4">
            <div className="flex min-w-0 items-center gap-2">
              <SidebarTrigger className="-ml-1" aria-label={t('openMenu')} />
              <Separator orientation="vertical" className="mr-2 h-4" />
              <span className="truncate text-sm font-semibold">{session.activeClub?.clubName}</span>
            </div>
            <NotificationCenter />
          </header>
          <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </AppProviders>
  )
}
