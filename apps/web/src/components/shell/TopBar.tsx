'use client'

import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  Check,
  ChevronDown,
  MapPin,
  Menu,
  Pencil,
  Search,
  UserPlus,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useRef, useState } from 'react'
import { Link, usePathname, useRouter } from '@/i18n/routing'
import { setClubContextAction } from '@/app/[locale]/(main)/settings/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { isSport } from '@/lib/format'
import {
  NAV,
  activeTab,
  visibleTabs,
  type NavSection,
  type NavTab,
  type SectionId,
  type TabId,
} from '@/lib/nav'
import { FAMILY_GRADIENT, familyOf, monogram } from '@/lib/sport'
import { cn } from '@/lib/utils'
import { AvatarMenu } from './AvatarMenu'

const MobileNav = dynamic(() => import('./MobileNav').then((m) => m.MobileNav), { ssr: false })

export type ShellClub = {
  clubId: string
  clubName: string
  sport: string
  role: 'admin' | 'member'
}

export type TopBarProps = {
  player: { name: string; email: string; photoUrl: string | null }
  /** The active club, when the player has one. */
  club: ShellClub | null
  /** Every club the player is an active member of. */
  clubs: ShellClub[]
  counts: Partial<Record<TabId, number>>
  authMode: 'clerk' | 'test'
}

type PrimaryAction = { href: string; label: string; icon: typeof Search }

/** Each view's one primary action, by section. */
function usePrimaryAction(section: SectionId, club: ShellClub | null): PrimaryAction {
  const t = useTranslations('Shell.actions')
  switch (section) {
    case 'home':
    case 'venues':
      return { href: '/games', label: t('findGame'), icon: Search }
    case 'games':
      return { href: '/venues', label: t('findVenue'), icon: MapPin }
    case 'profile':
      return { href: '/profile/edit', label: t('editProfile'), icon: Pencil }
    case 'teams':
      if (!club) return { href: '/onboarding', label: t('joinTeam'), icon: UserPlus }
      return club.role === 'admin'
        ? { href: '/events', label: t('newEvent'), icon: CalendarPlus }
        : { href: '/events', label: t('teamEvents'), icon: CalendarPlus }
  }
}

const barItem =
  'relative flex h-full items-center gap-1 px-3 text-sm font-semibold text-stadium-muted transition-colors duration-fast hover:bg-stadium-raised hover:text-stadium-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action data-[state=open]:bg-stadium-raised data-[state=open]:text-stadium-foreground'
const barItemActive =
  'text-stadium-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-action'
const iconButton =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-stadium-muted transition-colors duration-fast hover:bg-stadium-raised hover:text-stadium-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action'

export function TopBar({ player, club, clubs, counts, authMode }: TopBarProps) {
  const t = useTranslations('Shell')
  const tSport = useTranslations('Sports')
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [navLoaded, setNavLoaded] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const current = activeTab(pathname)
  const section = current?.section ?? NAV[0]!
  const viewer = { hasClub: club !== null, isAdmin: club?.role === 'admin' }
  const tabs = visibleTabs(section, viewer)
  const action = usePrimaryAction(section.id, club)
  const sportLabel = (s: string) => (isSport(s) ? tSport(s) : s)
  const tabLabel = (tab: NavTab) => t(`tabs.${tab.id}`)
  const isCurrent = (tab: NavTab) => current?.tab.id === tab.id

  const inTeams = section.id === 'teams'
  const crest =
    inTeams && club ? (
      <ClubCrest
        club={club}
        clubs={clubs}
        subtitle={`${sportLabel(club.sport)} · ${t(`roles.${club.role}`)}`}
      />
    ) : (
      <Link
        href="/profile"
        className="flex min-w-0 items-center gap-2.5 rounded-md pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
      >
        <Monogram text={monogram(player.name)} photoUrl={player.photoUrl} />
        <CrestText title={player.name} subtitle={t('crest.player', { count: clubs.length })} />
      </Link>
    )

  return (
    <header className="sticky top-0 z-40">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-action focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-action-foreground"
      >
        {t('skipToContent')}
      </a>
      <div className="border-b border-stadium-border bg-stadium text-stadium-foreground">
        <div className="flex h-14 items-stretch gap-1 px-1 lg:px-3">
          <button
            ref={menuButton}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => {
              setNavLoaded(true)
              setSheetOpen(true)
            }}
            className={cn(iconButton, 'self-center lg:hidden')}
          >
            <Menu className="size-5" aria-hidden />
            <span className="sr-only">{t('openMenu')}</span>
          </button>
          {navLoaded && (
            <MobileNav
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              viewer={viewer}
              currentTab={current?.tab.id ?? null}
              returnFocus={menuButton}
            />
          )}

          <div className="hidden items-center lg:flex">
            <button type="button" className={iconButton} onClick={() => router.back()}>
              <ArrowLeft className="size-4" aria-hidden />
              <span className="sr-only">{t('back')}</span>
            </button>
            <button type="button" className={iconButton} onClick={() => window.history.forward()}>
              <ArrowRight className="size-4" aria-hidden />
              <span className="sr-only">{t('forward')}</span>
            </button>
          </div>

          <div className="flex min-w-0 items-center lg:ml-1 lg:max-w-[18rem]">{crest}</div>

          <nav aria-label={t('sectionsLabel')} className="ml-2 hidden items-stretch lg:flex">
            {NAV.map((s) => (
              <SectionMenu
                key={s.id}
                section={s}
                tabs={visibleTabs(s, viewer)}
                active={s.id === section.id}
                label={t(`sections.${s.id}`)}
                tabLabel={tabLabel}
                isCurrent={isCurrent}
              />
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1 pl-1">
            <Link
              href={action.href}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-action px-2.5 text-sm font-semibold text-action-foreground transition-colors duration-fast hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stadium-foreground sm:px-3"
            >
              <action.icon className="size-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">{action.label}</span>
            </Link>
            <NotificationCenter
              triggerClassName={cn(iconButton, 'size-11 hover:bg-stadium-raised')}
            />
            <AvatarMenu player={player} authMode={authMode} buttonClassName={iconButton} />
          </div>
        </div>
      </div>

      <nav
        aria-label={t('tabsLabel', { section: t(`sections.${section.id}`) })}
        className="border-b bg-card"
      >
        <ul className="flex h-10 items-stretch overflow-x-auto px-1 [scrollbar-width:none] lg:px-3 [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab) => (
            <li key={tab.id} className="flex">
              <Link
                href={tab.href}
                aria-current={isCurrent(tab) ? 'page' : undefined}
                className="relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-sm text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:font-bold aria-[current=page]:text-foreground aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-3 aria-[current=page]:after:bottom-0 aria-[current=page]:after:h-0.5 aria-[current=page]:after:bg-action-ink"
              >
                {tabLabel(tab)}
                {counts[tab.id] !== undefined && (
                  <span className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums text-muted-foreground">
                    {counts[tab.id]}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}

function SectionMenu({
  section,
  tabs,
  active,
  label,
  tabLabel,
  isCurrent,
}: {
  section: NavSection
  tabs: NavTab[]
  active: boolean
  label: string
  tabLabel: (tab: NavTab) => string
  isCurrent: (tab: NavTab) => boolean
}) {
  if (tabs.length <= 1) {
    const only = tabs[0] ?? section.tabs[0]!
    return (
      <Link
        href={only.href}
        aria-current={active ? 'page' : undefined}
        className={cn(barItem, active && barItemActive)}
      >
        {label}
      </Link>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(barItem, active && barItemActive)}>
        {label}
        <ChevronDown className="size-3.5 opacity-70" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.id} asChild>
            <Link href={tab.href} className="cursor-pointer justify-between">
              <span className={cn(isCurrent(tab) && 'font-bold')}>{tabLabel(tab)}</span>
              {isCurrent(tab) && <Check className="size-4 text-action-ink" aria-hidden />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Monogram({
  text,
  photoUrl,
  sport,
}: {
  text: string
  photoUrl?: string | null
  sport?: string
}) {
  if (photoUrl) {
    return (
      <Avatar className="size-9 shrink-0">
        <AvatarImage src={photoUrl} alt="" />
        <AvatarFallback className="bg-stadium-raised text-xs font-bold text-stadium-foreground">
          {text}
        </AvatarFallback>
      </Avatar>
    )
  }
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-9 shrink-0 place-items-center text-xs font-bold tracking-wide',
        sport
          ? cn(
              'rounded-md bg-gradient-to-br text-family-foreground ring-1 ring-line/20',
              FAMILY_GRADIENT[familyOf(sport)],
            )
          : 'rounded-full bg-stadium-raised text-stadium-foreground ring-1 ring-line/15',
      )}
    >
      {text}
    </span>
  )
}

function CrestText({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <span className="min-w-0 text-left leading-tight">
      <span className="block truncate text-sm font-semibold text-stadium-foreground">{title}</span>
      <span className="block truncate text-xs text-stadium-muted">{subtitle}</span>
    </span>
  )
}

function ClubCrest({
  club,
  clubs,
  subtitle,
}: {
  club: ShellClub
  clubs: ShellClub[]
  subtitle: string
}) {
  const t = useTranslations('Shell')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex min-w-0 items-center gap-2.5 rounded-md py-1 pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action">
        <Monogram text={monogram(club.clubName)} sport={club.sport} />
        <CrestText title={club.clubName} subtitle={subtitle} />
        <ChevronDown className="size-3.5 shrink-0 text-stadium-muted" aria-hidden />
        <span className="sr-only">{t('switchClub')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60">
        <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {t('switchClub')}
        </DropdownMenuLabel>
        {clubs.map((c) => (
          <DropdownMenuItem
            key={c.clubId}
            onClick={() => setClubContextAction(c.clubId)}
            className="cursor-pointer gap-2"
          >
            <span className="min-w-0 flex-1 truncate font-semibold">{c.clubName}</span>
            {c.clubId === club.clubId && (
              <Check className="size-4 text-action-ink" aria-label={t('selected')} />
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/onboarding" className="cursor-pointer">
            {t('createOrJoin')}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
