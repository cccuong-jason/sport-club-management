'use client'

import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, usePathname } from '@/i18n/routing'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  NAV,
  activeTab,
  visibleTabs,
  type NavSection,
  type NavTab,
  type SectionId,
  type TabId,
} from '@/lib/nav'
import { cn } from '@/lib/utils'
import { AvatarMenu } from './AvatarMenu'

const MobileNav = dynamic(
  () => import(/* webpackChunkName: "menus" */ './MobileNav').then((m) => m.MobileNav),
  { ssr: false },
)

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
  /** Each section's icon, drawn by the server so the icons stay out of the bundle. */
  icons: Record<SectionId, ReactNode>
  /** The logo, drawn by the server for the same reason; it carries the brand's name. */
  logo: ReactNode
}

/**
 * The top bar (DESIGN.md section 5): the brand on the left; the sections as plain words, the bell,
 * the menu button on phones and, always last, the avatar (whose menu switches teams). On a page
 * with a hero it lies over the picture and scrolls away with it (styles/sport-art.css); on a
 * plain page it takes the page's colour and stays. A second row of pages appears only for a
 * section with more than one.
 */
export function TopBar({ player, club, clubs, counts, authMode, icons, logo }: TopBarProps) {
  const t = useTranslations('Shell')
  const pathname = usePathname() ?? '/'
  const [sheetOpen, setSheetOpen] = useState(false)
  const [navLoaded, setNavLoaded] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const current = activeTab(pathname)
  const section = current?.section ?? NAV[0]!
  const viewer = { hasClub: club !== null, isAdmin: club?.role === 'admin' }
  const tabs = visibleTabs(section, viewer)
  const tabLabel = (tab: NavTab) => t(`tabs.${tab.id}`)
  const isCurrent = (tab: NavTab) => current?.tab.id === tab.id
  const row = useRef<HTMLUListElement>(null)
  const here = current?.tab.id
  // On a narrow phone the row is longer than the screen: the current page's tab is always in sight.
  useEffect(() => {
    const tab = row.current?.querySelector<HTMLElement>('[aria-current]')
    if (tab) row.current!.scrollLeft = tab.offsetLeft - row.current!.clientWidth / 2
  }, [here])

  return (
    <header className="topbar">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-action focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-action-foreground"
      >
        {t('skipToContent')}
      </a>
      <div className="topbar-row">
        <div className="topbar-inner">
          <Link href="/home" className="topbar-brand">
            {logo}
          </Link>

          <nav aria-label={t('sectionsLabel')} className="mr-3 hidden items-center gap-1 lg:flex">
            {NAV.map((s) => (
              <SectionMenu
                key={s.id}
                section={s}
                tabs={visibleTabs(s, viewer)}
                active={s.id === section.id}
                label={t(`sections.${s.id}`)}
                icon={icons[s.id]}
                tabLabel={tabLabel}
                isCurrent={isCurrent}
              />
            ))}
          </nav>

          <NotificationCenter triggerClassName="topbar-icon" />
          <button
            ref={menuButton}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => {
              setNavLoaded(true)
              setSheetOpen(true)
            }}
            className="topbar-icon lg:hidden"
          >
            <Icon name="menu" className="size-5" />
            <span className="sr-only">{t('openMenu')}</span>
          </button>
          <AvatarMenu
            player={player}
            clubs={clubs}
            activeClubId={club?.clubId ?? null}
            authMode={authMode}
            buttonClassName="topbar-icon"
          />
          {navLoaded && (
            <MobileNav
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              viewer={viewer}
              icons={icons}
              currentTab={current?.tab.id ?? null}
              returnFocus={menuButton}
            />
          )}
        </div>
      </div>

      {tabs.length > 1 && (
        <nav
          aria-label={t('tabsLabel', { section: t(`sections.${section.id}`) })}
          className="topbar-tabs"
        >
          <ul ref={row}>
            {tabs.map((tab) => (
              <li key={tab.id} className="flex">
                <Link
                  href={tab.href}
                  aria-current={isCurrent(tab) ? 'page' : undefined}
                  className="topbar-tab"
                >
                  {tabLabel(tab)}
                  {counts[tab.id] !== undefined && (
                    <span className="tabular-nums">{counts[tab.id]}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  )
}

function SectionMenu({
  section,
  tabs,
  active,
  label,
  icon,
  tabLabel,
  isCurrent,
}: {
  section: NavSection
  tabs: NavTab[]
  active: boolean
  label: string
  icon: ReactNode
  tabLabel: (tab: NavTab) => string
  isCurrent: (tab: NavTab) => boolean
}) {
  if (tabs.length <= 1) {
    const only = tabs[0] ?? section.tabs[0]!
    return (
      <Link href={only.href} aria-current={active ? 'page' : undefined} className="topbar-link">
        {icon}
        {label}
      </Link>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="topbar-link" data-current={active || undefined}>
        {icon}
        {label}
        <Icon name="down" className="size-3.5 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.id} asChild>
            <Link href={tab.href} className="cursor-pointer justify-between">
              <span className={cn(isCurrent(tab) && 'font-bold')}>{tabLabel(tab)}</span>
              {isCurrent(tab) && <Icon name="check" className="size-4 text-action-ink" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
