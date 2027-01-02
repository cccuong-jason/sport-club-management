'use client'

import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { NotificationCenter } from '@/components/notifications/NotificationCenter'
import { RubberTrack } from '@/components/rubber/Rubber'
import { Link, usePathname } from '@/i18n/routing'
import { AvatarMenu } from './AvatarMenu'
import { SectionLinks } from './SectionLinks'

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
  authMode: 'clerk' | 'test'
  /** The logo, drawn by the server so it stays out of the bundle; it carries the brand's name. */
  logo: ReactNode
}

/**
 * The top bar (DESIGN.md section 5): the brand, which is the way Home; from 1024px the five main
 * places and "Create a game"; the bell and, always last, the avatar (whose menu switches teams). On a page with a hero it
 * lies over the picture and scrolls away with it (styles/hero.css); a page about one thing has its
 * own back button instead on a phone (styles/layout.css).
 */
export function TopBar({ player, club, clubs, authMode, logo }: TopBarProps) {
  const t = useTranslations('Shell')
  const pathname = usePathname()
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
          <RubberTrack
            as="nav"
            aria-label={t('sectionsLabel')}
            touch="x"
            className="rubber-bar topbar-nav"
          >
            <SectionLinks className="topbar-link" />
          </RubberTrack>
          {pathname !== '/games/new' && (
            <Link href="/games/new" className="btn btn-primary btn-small topbar-create">
              {t('actions.createGame')}
            </Link>
          )}
          <NotificationCenter triggerClassName="topbar-icon" />
          <AvatarMenu
            player={player}
            clubs={clubs}
            activeClubId={club?.clubId ?? null}
            authMode={authMode}
            buttonClassName="topbar-icon"
          />
        </div>
      </div>
    </header>
  )
}
