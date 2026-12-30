import { render, screen } from '@testing-library/react'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'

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
