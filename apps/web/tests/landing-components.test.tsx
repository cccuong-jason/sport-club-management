import { fireEvent, render, screen, within } from '@testing-library/react'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { NO_CHOICES } from '@/lib/finder'

beforeEach(() => void (globalThis.__TEST_INTL__.locale = 'vi'))

const signIn = (path: string) => `/vi/sign-in?redirect_url=${encodeURIComponent(path)}`

test('the landing header: what needs an account goes through sign-in and comes back to its page', async () => {
  render(await LandingHeader({ choices: { ...NO_CHOICES, sport: 'tennis' } }))
  const header = within(screen.getByRole('banner'))
  const href = (name: string) => header.getAllByRole('link', { name })[0]!.getAttribute('href')
  expect(href('Brand.name')).toBe('/vi')
  expect(href('Landing.signIn')).toBe(signIn('/vi/welcome?sport=tennis'))
  // Finding a game needs none.
  expect(href('Landing.nav.find')).toBe('/vi?sport=tennis#city')
  expect(href('Landing.nav.map')).toBe(signIn('/vi/venues'))
  expect(href('Landing.nav.create')).toBe(signIn('/vi/games/new?sport=tennis'))
  expect(href('Landing.nav.teams')).toBe(signIn('/vi/teams'))
  // Both languages, once in the bar, and they keep what was chosen.
  const [languages] = header.getAllByRole('group', { name: 'Shell.language.label' })
  const [vi, en] = within(languages!).getAllByRole('link')
  expect(vi).toHaveAttribute('aria-current', 'true')
  expect(en).toHaveAttribute('href', '/en?sport=tennis')
  expect(en).toHaveAttribute('lang', 'en')
  expect(en).not.toHaveAttribute('aria-current')
})

test("the phone's menu is a dialog with every link and both languages; a link closes it", async () => {
  render(await LandingHeader({}))
  const menu = document.querySelector('dialog')!
  const close = vi.fn()
  menu.showModal = () => void (menu.open = true)
  menu.close = close
  // jsdom does not know `command`, so this is also the way of an older browser.
  fireEvent.click(screen.getByRole('button', { name: 'Landing.nav.open' }))
  expect(menu).toHaveAttribute('open')
  expect(menu).toHaveAccessibleName('Landing.nav.label')
  const inside = within(menu)
  for (const name of ['find', 'map', 'create', 'teams'])
    expect(inside.getByRole('link', { name: `Landing.nav.${name}` })).toBeInTheDocument()
  expect(inside.getByRole('group', { name: 'Shell.language.label' })).toBeInTheDocument()
  fireEvent.click(inside.getByRole('button', { name: 'Landing.nav.close' }))
  expect(close).toHaveBeenCalledTimes(1)
  const link = inside.getByRole('link', { name: 'Landing.nav.find' })
  link.addEventListener('click', (e) => e.preventDefault())
  fireEvent.click(link)
  expect(close).toHaveBeenCalledTimes(2)
})

test('the footer leads to what there is, has the theme switch and no dead or mail link', async () => {
  render(await Footer())
  for (const [name, path] of [
    ['Landing.nav.create', '/vi/games/new'],
    ['Landing.foot.calendar', '/vi/games/mine'],
    ['Landing.nav.map', '/vi/venues'],
    ['Landing.foot.meet', '/vi/venues/meet'],
    ['Landing.nav.teams', '/vi/teams'],
    ['Landing.foot.attendance', '/vi/reports/attendance'],
    ['Landing.foot.funds', '/vi/funds'],
    ['Landing.foot.card', '/vi/profile/card'],
  ] as const)
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', signIn(path))
  expect(screen.getByRole('link', { name: 'Landing.nav.find' })).toHaveAttribute('href', '/vi#city')
  expect(screen.getByRole('link', { name: 'Landing.foot.faq' })).toHaveAttribute('href', '#faq')
  expect(screen.getByRole('button', { name: 'Shell.theme.label' })).toBeInTheDocument()
  expect(document.querySelector('a[href^="mailto:"], a[href="#"]')).toBeNull()
})
