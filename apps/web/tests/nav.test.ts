import { NAV, TAB_IDS, activeSection, activeTab, underPath, visibleTabs } from '@/lib/nav'
import en from '@/messages/en.json'

test('underPath matches whole segments only', () => {
  expect(underPath('/team', '/team')).toBe(true)
  expect(underPath('/team/abc', '/team')).toBe(true)
  expect(underPath('/teams', '/team')).toBe(false)
})

test.each([
  ['/home', 'home', 'home'],
  ['/games', 'games', 'gamesOpen'],
  ['/games/mine', 'games', 'gamesMine'],
  ['/games/mine/map', 'games', 'gamesMine'],
  ['/profile', 'profile', 'profileCard'],
  ['/profile/edit', 'profile', 'profileEdit'],
  ['/profile/account/delete', 'profile', 'profileAccount'],
  ['/teams', 'teams', 'teamsMine'],
  ['/onboarding', 'teams', 'teamsMine'],
  ['/dashboard', 'teams', 'teamsOverview'],
  ['/team', 'teams', 'teamsMembers'],
  ['/team/0190a3b4', 'teams', 'teamsMembers'],
  ['/events/0190a3b4', 'teams', 'teamsEvents'],
  ['/attendance/0190a3b4', 'teams', 'teamsEvents'],
  ['/match-payments/0190a3b4', 'teams', 'teamsVoting'],
  ['/leaderboard', 'teams', 'teamsSeasons'],
  ['/reports/attendance', 'teams', 'teamsReports'],
  ['/venues', 'venues', 'venues'],
  ['/venues/meet', 'venues', 'venues'],
])('%s belongs to %s / %s', (path, section, tab) => {
  expect(activeTab(path)).toMatchObject({ section: { id: section }, tab: { id: tab } })
})

test('unknown paths fall back to the home section with no active tab', () => {
  expect(activeTab('/notifications')).toBeNull()
  expect(activeSection('/notifications').id).toBe('home')
})

test('club tabs need an active club; reports need an admin', () => {
  const teams = NAV.find((s) => s.id === 'teams')!
  expect(visibleTabs(teams, { hasClub: false, isAdmin: false }).map((t) => t.id)).toEqual([
    'teamsMine',
  ])
  const member = visibleTabs(teams, { hasClub: true, isAdmin: false }).map((t) => t.id)
  expect(member).toContain('teamsFunds')
  expect(member).not.toContain('teamsReports')
  expect(visibleTabs(teams, { hasClub: true, isAdmin: true }).map((t) => t.id)).toContain(
    'teamsReports',
  )
})

test('every section and tab has a label and every tab id is used once', () => {
  const tabs = NAV.flatMap((s) => s.tabs.map((t) => t.id))
  expect([...tabs].sort()).toEqual([...TAB_IDS].sort())
  for (const s of NAV) expect(en.Shell.sections[s.id]).toBeTruthy()
  for (const id of TAB_IDS) expect(en.Shell.tabs[id]).toBeTruthy()
})
