import { render, screen } from '@testing-library/react'
import type { GamePublic } from '@scm/contract'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { forVisitor } from '@/lib/landing'

// An async server component of its own, tested in shell-components.
vi.mock('@/components/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }))

test('the landing header has the brand and a plain link to sign in', async () => {
  globalThis.__TEST_INTL__.locale = 'vi'
  render(await LandingHeader({}))
  expect(screen.getByRole('link', { name: 'Brand.name' })).toHaveAttribute('href', '/vi')
  expect(screen.getByRole('link', { name: 'Landing.signIn' })).toHaveAttribute(
    'href',
    '/vi/sign-in?redirect_url=%2Fvi%2Fwelcome',
  )
})

test('the footer has the way in for a team, the theme switch and no dead or mail link', async () => {
  render(await Footer())
  expect(screen.getByRole('link', { name: 'Landing.teams.cta' })).toHaveAttribute(
    'href',
    expect.stringContaining('/sign-up?redirect_url='),
  )
  expect(screen.getByRole('button', { name: 'Shell.theme.label' })).toBeInTheDocument()
  expect(document.querySelector('a[href^="mailto:"], a[href="#"]')).toBeNull()
})

test('a visitor sees the organiser by given name and never a phone number in a note', () => {
  const game = (note: string | null) =>
    forVisitor({ organiserName: 'Tran Van Minh', note } as GamePublic)
  expect(game('Friendly, 5 v 5 at 19:30')).toMatchObject({
    organiserName: 'Minh',
    note: 'Friendly, 5 v 5 at 19:30',
  })
  for (const note of ['Call 0912345678', 'Zalo 0912 345 678', 'Zalo 0912.345.678'])
    expect(game(note).note).toBeNull()
})
