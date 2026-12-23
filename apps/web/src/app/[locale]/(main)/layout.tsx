import { AppProviders } from '@/components/providers/AppProviders'
import { TopBar, type ShellClub } from '@/components/shell/TopBar'
import { isClerkConfigured } from '@/lib/clerk-env'
import { requireSession } from '@/lib/server/session'

/**
 * The signed-in player shell (ADR 0051): a top bar, no sidebar; `.page` (styles/shell.css) centres
 * the content and lets a `.bleed` child take the full width. Home, Games, Profile
 * and Venues need a signed-in player only; every Teams page checks its own club (requireClub).
 */
export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession()
  const clubs: ShellClub[] = session.memberships
    .filter((m) => m.status === 'active')
    .map(({ clubId, clubName, sport, role }) => ({ clubId, clubName, sport, role }))
  const club = clubs.find((c) => c.clubId === session.ctx?.clubId) ?? null

  return (
    <AppProviders>
      <div className="flex min-h-screen flex-col">
        <TopBar
          player={{ name: session.name, email: session.email, photoUrl: session.photoUrl }}
          club={club}
          clubs={clubs}
          counts={{ teamsMine: session.memberships.length }}
          authMode={isClerkConfigured() ? 'clerk' : 'test'}
        />
        <main id="main" tabIndex={-1} className="page">
          {children}
        </main>
      </div>
    </AppProviders>
  )
}
