/**
 * The signed-in app's places (ADR 0051, 0078): five main ones, in the bar at a phone's lower edge
 * and in the header from 1024px. A section's further pages are listed at the end of its own pages
 * (`SectionPages`), or on its `hub` alone. Home is the logo. Pure data: the shell renders it, tests check it. Labels are
 * `Shell.sections.<section>` and `Shell.tabs.<tab>` in the messages files.
 */

export const SECTION_IDS = ['games', 'schedule', 'map', 'teams', 'card'] as const
export type SectionId = (typeof SECTION_IDS)[number]

export const TAB_IDS = [
  'gamesOpen',
  'gamesMine',
  'mapMine',
  'venues',
  'mapMeet',
  'teamsMine',
  'teamsOverview',
  'teamsMembers',
  'teamsEvents',
  'teamsCalendar',
  'teamsVoting',
  'teamsSeasons',
  'teamsFunds',
  'teamsReports',
  'profileCard',
  'profileEdit',
  'profileAccount',
] as const
export type TabId = (typeof TAB_IDS)[number]

export type NavTab = {
  id: TabId
  href: string
  /** Other path prefixes that belong to this tab (detail pages reached from it). */
  also?: readonly string[]
  /** Only for an active club. */
  club?: boolean
  /** Only for club admins. */
  admin?: boolean
}

/** A section opens at its first tab. */
export type NavSection = {
  id: SectionId
  /** The one page that lists the others; they have a button back to it. Without it every page does. */
  hub?: string
  tabs: readonly [NavTab, ...NavTab[]]
}

export const NAV: readonly NavSection[] = [
  { id: 'games', tabs: [{ id: 'gamesOpen', href: '/games' }] },
  { id: 'schedule', tabs: [{ id: 'gamesMine', href: '/games/mine' }] },
  {
    id: 'map',
    tabs: [
      { id: 'mapMine', href: '/games/mine/map' },
      { id: 'venues', href: '/venues' },
      { id: 'mapMeet', href: '/venues/meet' },
    ],
  },
  {
    id: 'teams',
    hub: '/team',
    tabs: [
      { id: 'teamsMine', href: '/teams', also: ['/onboarding'] },
      { id: 'teamsOverview', href: '/dashboard', club: true },
      { id: 'teamsMembers', href: '/team', also: ['/invite'], club: true },
      { id: 'teamsEvents', href: '/events', also: ['/attendance'], club: true },
      { id: 'teamsCalendar', href: '/calendar', club: true },
      { id: 'teamsVoting', href: '/voting', also: ['/match-payments'], club: true },
      { id: 'teamsSeasons', href: '/seasons', also: ['/leaderboard'], club: true },
      { id: 'teamsFunds', href: '/funds', club: true },
      { id: 'teamsReports', href: '/reports', club: true, admin: true },
    ],
  },
  {
    id: 'card',
    hub: '/profile',
    tabs: [
      { id: 'profileCard', href: '/profile' },
      { id: 'profileEdit', href: '/profile/edit' },
      { id: 'profileAccount', href: '/profile/account' },
    ],
  },
]

/** `/team` matches `/team` and `/team/x`, never `/teams`. */
export function underPath(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** The tabs a viewer may see: club tabs need an active club, admin tabs an admin. */
export function visibleTabs(
  section: NavSection,
  viewer: { hasClub: boolean; isAdmin: boolean },
): NavTab[] {
  return section.tabs.filter((t) => (!t.club || viewer.hasClub) && (!t.admin || viewer.isAdmin))
}

/**
 * The tab a path belongs to: the longest matching href or `also` prefix wins, so
 * `/games/mine` is the schedule, not the open games. Null on Home and on pages of no section.
 */
export function activeTab(pathname: string): { section: NavSection; tab: NavTab } | null {
  let best: { section: NavSection; tab: NavTab; len: number } | null = null
  for (const section of NAV) {
    for (const tab of section.tabs) {
      for (const prefix of [tab.href, ...(tab.also ?? [])]) {
        if (underPath(pathname, prefix) && (!best || prefix.length > best.len)) {
          best = { section, tab, len: prefix.length }
        }
      }
    }
  }
  return best && { section: best.section, tab: best.tab }
}
