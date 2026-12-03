import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { BRAND } from '@scm/contract'
import { CapabilitiesSection } from '@/components/landing/CapabilitiesSection'
import { FinalCta } from '@/components/landing/FinalCta'
import { Footer } from '@/components/landing/Footer'
import { HeroSection } from '@/components/landing/HeroSection'
import { HowItWorksSection } from '@/components/landing/HowItWorksSection'
import { LandingHeader } from '@/components/landing/LandingHeader'

vi.mock('@/components/LanguageSwitcher', () => ({
  LanguageSwitcher: () => <div>Language switcher</div>,
}))

vi.mock('@/components/mode-toggle', () => ({
  ModeToggle: () => <div>Theme toggle</div>,
}))

beforeEach(() => {
  const translations: Record<string, string> = {
    'Landing.Header.howItWorks': 'How it works',
    'Landing.Header.features': 'Features',
    'Landing.Header.dashboard': 'Dashboard',
    'Landing.Header.getStarted': 'Get started',
    'Landing.Hero.training': 'Training',
    'Landing.Hero.manageYour': 'Manage your',
    'Landing.Hero.squad': 'Squad',
    'Landing.Hero.description': 'Run your club from one place.',
    'Landing.Hero.returnToDashboard': 'Return to dashboard',
    'Landing.Hero.getStartedFree': 'Get started free',
    'Landing.Hero.explore': 'Explore',
    'Landing.Hero.ticker.payment': 'Payment received',
    'Landing.Hero.ticker.updated': 'Treasury updated',
    'Landing.Hero.ticker.alex': 'Alex checked in',
    'Landing.Hero.ticker.match': 'Match posted',
    'Landing.Hero.ticker.players': '12 players confirmed',
    'Landing.Hero.ticker.dues': 'Monthly dues collected',
    'Landing.Hero.ticker.sarah': 'Sarah paid dues',
    'Landing.HowItWorks.title': 'How it works',
    'Landing.HowItWorks.heading': 'Three steps',
    'Landing.HowItWorks.description': 'Launch your club workflow.',
    'Landing.HowItWorks.steps.step1.name': 'Join',
    'Landing.HowItWorks.steps.step1.description': 'Players join the club.',
    'Landing.HowItWorks.steps.step2.name': 'Plan',
    'Landing.HowItWorks.steps.step2.description': 'Schedule events quickly.',
    'Landing.HowItWorks.steps.step3.name': 'Collect',
    'Landing.HowItWorks.steps.step3.description': 'Track dues and penalties.',
    'Landing.Capabilities.description1': 'Everything you need',
    'Landing.Capabilities.description2': 'to run a modern club',
    'Landing.Capabilities.items.attendance.title': 'Attendance',
    'Landing.Capabilities.items.attendance.description': 'Track every session.',
    'Landing.Capabilities.items.finances.title': 'Finances',
    'Landing.Capabilities.items.finances.description': 'See club cash flow.',
    'Landing.Capabilities.items.statistics.title': 'Statistics',
    'Landing.Capabilities.items.statistics.description': 'Spot top performers.',
    'Landing.Capabilities.viewMore': 'View more',
    'Landing.FinalCta.title1': 'Ready to',
    'Landing.FinalCta.title2': 'launch',
    'Landing.FinalCta.description': 'Start organizing your club today.',
    'Landing.FinalCta.dashboard': 'Open dashboard',
    'Landing.FinalCta.button': 'Start free',
    'Landing.Footer.sloganTop': 'Built for clubs',
    'Landing.Footer.sloganMain': 'Win <strong>together</strong>',
    'Landing.Footer.ctaButton': 'Create account',
    'Landing.Footer.quotes.1': 'Attendance handled.',
    'Landing.Footer.quotes.2': 'Finances organized.',
    'Landing.Footer.quotes.3': 'Everyone aligned.',
    'Landing.Footer.nav.features': 'Features',
    'Landing.Footer.nav.howItWorks': 'How it works',
    'Landing.Footer.copyright': 'All rights reserved',
    'Meta.tagline': 'Pitches you can trust.',
  }

  globalThis.__TEST_INTL__.translate = (key: string) => translations[key] ?? key
})

test('LandingHeader swaps between sign-in and dashboard actions', () => {
  const { rerender } = render(<LandingHeader userId={null} />)
  expect(screen.getByRole('link', { name: BRAND.name })).toHaveAttribute('href', '/')

  expect(screen.getAllByText('How it works')).toHaveLength(2)
  expect(screen.getAllByText('Language switcher')).toHaveLength(2)
  expect(screen.getAllByText('Get started')).toHaveLength(2)

  rerender(<LandingHeader userId="user-1" />)
  expect(screen.getAllByText('Dashboard')).toHaveLength(2)
})

test('Landing CTAs are plain links to sign-in (no auth SDK on public pages)', () => {
  const { rerender } = render(<LandingHeader userId={null} />)

  expect(screen.getAllByRole('link', { name: 'Get started' })[0]).toHaveAttribute(
    'href',
    '/sign-in',
  )

  rerender(<HeroSection userId={null} />)
  expect(screen.getByRole('link', { name: 'Get started free' })).toHaveAttribute('href', '/sign-in')

  rerender(<FinalCta userId={null} />)
  expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/sign-in')
})

test('HeroSection and FinalCta render the authenticated and unauthenticated CTAs', () => {
  const { rerender } = render(<HeroSection userId={null} />)

  expect(screen.getByText('Manage your')).toBeInTheDocument()
  expect(screen.getByText('Payment received')).toBeInTheDocument()
  expect(screen.getByText('Get started free')).toBeInTheDocument()

  rerender(<HeroSection userId="user-1" />)
  expect(screen.getByText('Return to dashboard')).toBeInTheDocument()

  rerender(<FinalCta userId={null} />)
  expect(screen.getByText('Start free')).toBeInTheDocument()

  rerender(<FinalCta userId="user-1" />)
  expect(screen.getByText('Open dashboard')).toBeInTheDocument()
})

test('HowItWorksSection renders core content', () => {
  render(
    <>
      <HowItWorksSection />
    </>,
  )

  expect(screen.getByText('Three steps')).toBeInTheDocument()
  expect(screen.getByText('Join')).toBeInTheDocument()
})

test('CapabilitiesSection shows hover details and the floating cursor helper', () => {
  render(<CapabilitiesSection />)

  const section = screen.getByText('Attendance').closest('section')
  expect(section).not.toBeNull()
  if (!section) {
    throw new Error('Expected capabilities section')
  }

  fireEvent.mouseEnter(section)
  fireEvent.mouseEnter(screen.getByText('Attendance'))

  expect(screen.getByText('Track every session.')).toBeInTheDocument()
  expect(screen.getByText('View more')).toBeInTheDocument()
})

test('Footer renders navigation and sign-up links', () => {
  render(<Footer />)

  expect(screen.getByText('Built for clubs')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Create account/i })).toHaveAttribute('href', '/sign-up')

  expect(screen.getByRole('link', { name: BRAND.name })).toHaveAttribute('href', '/')
  expect(screen.getByText('Pitches you can trust.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Features' })).toHaveAttribute('href', '#features')
  expect(document.querySelector('a[href^="mailto:"]')).toBeNull()
  expect(document.querySelector('a[href="#"]')).toBeNull()
})
