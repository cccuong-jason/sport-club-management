import { render, screen } from '@testing-library/react'
import type { GamePublic } from '@scm/contract'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { forVisitor, signUpHref } from '@/lib/landing'

test('the landing header has the brand, both languages and a plain link to sign in', () => {
  globalThis.__TEST_INTL__.locale = 'vi'
  render(<LandingHeader />)
  expect(screen.getByRole('link', { name: 'Brand.name' })).toHaveAttribute('href', '/vi')
  expect(screen.getByRole('link', { name: 'Landing.signIn' })).toHaveAttribute(
    'href',
    '/vi/sign-in',
  )
  expect(screen.getByRole('group', { name: 'Shell.language.label' })).toBeInTheDocument()
})

test('the footer has the tagline, the theme switch and no dead or mail link', () => {
  render(<Footer />)
  expect(screen.getByText('Brand.tagline')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Shell.theme.label' })).toBeInTheDocument()
  expect(document.querySelector('a[href^="mailto:"], a[href="#"]')).toBeNull()
})

test('sign-up leads on to the page the visitor asked for', () => {
  expect(signUpHref('vi', '/games?sport=tennis')).toBe(
    '/vi/sign-up?redirect_url=%2Fvi%2Fgames%3Fsport%3Dtennis',
  )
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
