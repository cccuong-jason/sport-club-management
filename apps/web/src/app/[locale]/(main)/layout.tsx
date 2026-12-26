import { Icon } from '@/components/icons/Icon'
import { getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { AppProviders } from '@/components/providers/AppProviders'
import { TopBar, type ShellClub } from '@/components/shell/TopBar'
import { isClerkConfigured } from '@/lib/clerk-env'
import { requireSession } from '@/lib/server/session'

const icon = 'size-[1.125rem] shrink-0'
const ICONS = {
  home: <Icon name="person" className={icon} />,
  games: <Icon name="search" className={icon} />,
  profile: <Icon name="trophy" className={icon} />,
  teams: <Icon name="people" className={icon} />,
  venues: <Icon name="place" className={icon} />,
}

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
  const tBrand = await getTranslations('Brand')
  const club = clubs.find((c) => c.clubId === session.ctx?.clubId) ?? null

  return (
    <AppProviders>
      <div className="flex min-h-screen flex-col">
        <TopBar
          player={{ name: session.name, email: session.email, photoUrl: session.photoUrl }}
          club={club}
          clubs={clubs}
          counts={{ teamsMine: session.memberships.length }}
          icons={ICONS}
          logo={<Logo name={tBrand('name')} />}
          authMode={isClerkConfigured() ? 'clerk' : 'test'}
        />
        <main id="main" tabIndex={-1} className="page">
          {children}
        </main>
      </div>
    </AppProviders>
  )
}
