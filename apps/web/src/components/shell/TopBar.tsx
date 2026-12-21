'use client'

import { Check, ChevronDown, Menu, Search } from 'lucide-react'
import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useRef, useState } from 'react'
import { Link, usePathname } from '@/i18n/routing'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NAV, activeTab, visibleTabs, type NavSection, type NavTab, type TabId } from '@/lib/nav'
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

const barItem =
  'flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-stadium-muted transition-colors duration-fast hover:bg-stadium-raised hover:text-stadium-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action data-[state=open]:bg-stadium-raised data-[state=open]:text-stadium-foreground'
const barItemActive = 'bg-stadium-raised text-stadium-foreground'
const iconButton =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-stadium-muted transition-colors duration-fast hover:bg-stadium-raised hover:text-stadium-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action'

/**
 * The top bar, calm (DESIGN.md section 5): the brand on the left, the sections (the current one
 * filled), and on the right only "Find a game", the bell and the avatar (whose menu switches
 * teams). No rule under it. A second row of pages appears only for a section with more than one,
 * as filled pills on the page.
 */
export function TopBar({ player, club, clubs, counts, authMode }: TopBarProps) {
  const t = useTranslations('Shell')
  const tBrand = useTranslations('Brand')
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
  // The brand's last word lit, the rest white.
  const brand = tBrand('name').split(' ')
  const lit = brand.pop()

  return (
    <header className="sticky top-0 z-40">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-action focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-action-foreground"
      >
        {t('skipToContent')}
      </a>
      <div className="bg-stadium text-stadium-foreground">
        <div className="flex h-16 items-center gap-1 px-2 lg:px-6">
          <button
            ref={menuButton}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => {
              setNavLoaded(true)
              setSheetOpen(true)
            }}
            className={cn(iconButton, 'lg:hidden')}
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

          <Link
            href="/home"
            className="inline-flex min-h-11 items-center rounded-lg px-1 font-heading text-xl uppercase tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action lg:mr-4"
          >
            {brand.join(' ')}
            <span className="text-action">{lit}</span>
          </Link>

          <nav aria-label={t('sectionsLabel')} className="hidden items-center gap-1 lg:flex">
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
              href="/games"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-action px-3 text-sm font-semibold text-action-foreground transition-colors duration-fast hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stadium-foreground sm:px-4"
            >
              <Search className="size-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">{t('actions.findGame')}</span>
            </Link>
            <NotificationCenter triggerClassName={iconButton} />
            <AvatarMenu
              player={player}
              clubs={clubs}
              activeClubId={club?.clubId ?? null}
              authMode={authMode}
              buttonClassName={iconButton}
            />
          </div>
        </div>
      </div>

      {tabs.length > 1 && (
        <nav
          aria-label={t('tabsLabel', { section: t(`sections.${section.id}`) })}
          className="bg-background"
        >
          <ul className="flex items-center gap-1 overflow-x-auto px-4 py-2 [scrollbar-width:none] lg:px-6 [&::-webkit-scrollbar]:hidden">
            {tabs.map((tab) => (
              <li key={tab.id} className="flex">
                <Link
                  href={tab.href}
                  aria-current={isCurrent(tab) ? 'page' : undefined}
                  className="flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-sm text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
                >
                  {tabLabel(tab)}
                  {counts[tab.id] !== undefined && (
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {counts[tab.id]}
                    </span>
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
