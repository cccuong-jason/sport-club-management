/**
 * The signed-in app's information architecture (ADR 0051): five sections, each with sub-tabs.
 * Pure data: the top bar renders it, tests check it. Labels are `Shell.sections.<section>` and
 * `Shell.tabs.<tab>` in the messages files.
 */

export const SECTION_IDS = ['home', 'games', 'profile', 'teams', 'venues'] as const
export type SectionId = (typeof SECTION_IDS)[number]

export const TAB_IDS = [
  'home',
  'gamesOpen',
  'gamesMine',
  'profileCard',
  'profileEdit',
  'profileAccount',
  'teamsMine',
  'teamsOverview',
  'teamsMembers',
  'teamsEvents',
  'teamsCalendar',
  'teamsVoting',
  'teamsSeasons',
  'teamsFunds',
  'teamsReports',
  'venues',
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

export type NavSection = { id: SectionId; tabs: readonly NavTab[] }

export const NAV: readonly NavSection[] = [
  { id: 'home', tabs: [{ id: 'home', href: '/home' }] },
  {
    id: 'games',
    tabs: [
      { id: 'gamesOpen', href: '/games' },
      { id: 'gamesMine', href: '/games/mine' },
    ],
  },
  {
    id: 'profile',
    tabs: [
      { id: 'profileCard', href: '/profile' },
      { id: 'profileEdit', href: '/profile/edit' },
      { id: 'profileAccount', href: '/profile/account' },
    ],
  },
  {
    id: 'teams',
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
  { id: 'venues', tabs: [{ id: 'venues', href: '/venues' }] },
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
 * `/games/mine` is "my games", not "open games".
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

/** The section a path belongs to; unknown paths (notifications, settings) fall back to home. */
export function activeSection(pathname: string): NavSection {
  return activeTab(pathname)?.section ?? NAV[0]!
}
