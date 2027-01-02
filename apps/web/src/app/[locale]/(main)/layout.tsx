import { Icon } from '@/components/icons/Icon'
import { getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { AppProviders } from '@/components/providers/AppProviders'
import { RubberMotion } from '@/components/rubber/RubberMotion'
import { ServiceWorker } from '@/components/shell/ServiceWorker'
import { KitIcon } from '@/components/shell/KitIcon'
import { BottomNav } from '@/components/shell/SectionLinks'
import { SectionPages } from '@/components/shell/SectionPages'
import { TopBar, type ShellClub } from '@/components/shell/TopBar'
import { isClerkConfigured } from '@/lib/clerk-env'
import { requireSession } from '@/lib/server/session'

const ICONS = {
  games: <Icon upright name="ball" />,
  schedule: <Icon upright name="day" />,
  map: <Icon upright name="place" />,
  teams: <Icon upright name="people" />,
  card: <KitIcon />,
}

/**
 * The signed-in player shell (ADR 0051): a top bar, and on phones the five main places
 * at the lower edge (ADR 0078); `.page` (styles/shell.css) centres
 * the content and lets a `.bleed` child take the full width. Only the pages of a team need a club;
 * each checks its own (requireClub).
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
      <ServiceWorker />
      <RubberMotion />
      <div className="flex min-h-screen flex-col">
        <TopBar
          player={{ name: session.name, email: session.email, photoUrl: session.photoUrl }}
          club={club}
          clubs={clubs}
          logo={<Logo name={tBrand('name')} />}
          authMode={isClerkConfigured() ? 'clerk' : 'test'}
        />
        <main id="main" tabIndex={-1} className="page">
          {children}
          <SectionPages viewer={{ hasClub: club !== null, isAdmin: club?.role === 'admin' }} />
        </main>
        <BottomNav icons={ICONS} />
      </div>
    </AppProviders>
  )
}
