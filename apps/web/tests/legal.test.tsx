import { render, screen, within } from '@testing-library/react'
import { LegalDocument } from '@/components/legal/LegalDocument'
import { LegalLine, LegalLinks, LegalNote } from '@/components/legal/LegalLinks'
import { Footer } from '@/components/landing/Footer'
import {
  CLERK_TRIAL,
  DATA_KINDS,
  LEGAL_SECTIONS,
  LEGAL_VALUES,
  legalState,
  type LegalPage,
  type LegalValues,
} from '@/lib/legal'
import en from '@/messages/en.json'
import vi_ from '@/messages/vi.json'

vi.mock('next/server', () => ({ connection: async () => undefined }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found')
  },
}))

const FILLED: LegalValues = {
  responsible: 'Example Group',
  contactEmail: 'privacy@example.com',
  minimumAge: 99,
  effectiveFrom: '2027-02-01',
}
const PAGES = ['privacy', 'terms'] as const

beforeEach(() => {
  globalThis.__TEST_INTL__.locale = 'vi'
  vi.stubEnv('COMPONENT_GALLERY', '')
})
afterEach(() => vi.unstubAllEnvs())

test('the values are empty or usable', () => {
  const { responsible, contactEmail, minimumAge, effectiveFrom } = LEGAL_VALUES
  if (responsible !== null) expect(responsible.trim()).not.toBe('')
  if (contactEmail !== null) expect(contactEmail).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
  if (minimumAge !== null) expect(Number.isInteger(minimumAge) && minimumAge > 0).toBe(true)
  if (effectiveFrom !== null) expect(effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

test('one missing value keeps both pages closed; a review sees a draft', () => {
  expect(legalState(FILLED)).toBe('public')
  for (const key of Object.keys(FILLED)) {
    expect(legalState({ ...FILLED, [key]: null }), key).toBe('hidden')
    expect(legalState({ ...FILLED, [key]: null }, true), key).toBe('draft')
  }
  expect(legalState({ ...FILLED, contactEmail: '' })).toBe('hidden')
})

test('while they are closed no link leads to them and the pages are not found', async () => {
  const missing = { ...FILLED, contactEmail: null }
  for (const Part of [LegalLinks, LegalLine, LegalNote])
    expect(await Part({ state: 'hidden' })).toBeNull()
  for (const page of PAGES)
    await expect(LegalDocument({ page, values: missing })).rejects.toThrow('not found')
  // The start page follows the values of the day.
  render(await Footer())
  const open = legalState() === 'public'
  expect(document.querySelectorAll('a[href="/vi/privacy"], a[href="/vi/terms"]')).toHaveLength(
    open ? 2 : 0,
  )
})

test('once they are open the links stand in the three places', async () => {
  vi.stubEnv('COMPONENT_GALLERY', 'true')
  render(await Footer())
  for (const page of PAGES)
    expect(screen.getByRole('link', { name: `Legal.${page}.title` })).toHaveAttribute(
      'href',
      `/vi/${page}`,
    )
  render(await LegalLine({ state: 'public' }))
  const line = within(screen.getByRole('navigation', { name: 'Legal.links' }))
  expect(line.getAllByRole('link')).toHaveLength(2)
  render(await LegalNote({ state: 'public' }))
  expect(screen.getByText('Legal.signUp')).toBeInTheDocument()
})

test.each(PAGES)(
  '%s: each entry of the contents leads to a part with its summary',
  async (page) => {
    render(await LegalDocument({ page, values: FILLED }))
    const contents = within(screen.getByRole('navigation', { name: 'Legal.toc' }))
    const links = contents.getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(
      LEGAL_SECTIONS[page].map(({ id }) => `#${id}`),
    )
    for (const { id } of LEGAL_SECTIONS[page])
      expect(document.getElementById(id)).toHaveTextContent(`Legal.${page}.sections.${id}.short`)
    expect(screen.queryByText('Legal.draft')).toBeNull()
  },
)

type Words = { title: string; short: string; text?: Record<string, string>; rows?: object }

test.each([
  ['vi', vi_],
  ['en', en],
] as const)('%s: every sentence in the messages is on the page, and no other', (_, messages) => {
  for (const page of PAGES) {
    const sections = messages.Legal[page].sections as unknown as Record<string, Words>
    expect(Object.keys(sections)).toEqual(LEGAL_SECTIONS[page as LegalPage].map(({ id }) => id))
    for (const { id, text, list = [] } of LEGAL_SECTIONS[page])
      // The trial's sentence stays in the messages when CLERK_TRIAL takes it off the page.
      expect(
        Object.keys(sections[id]!.text ?? {}).filter((k) => CLERK_TRIAL || k !== 'clerkTrial'),
        `${page} ${id}`,
      ).toEqual([...text, ...list])
  }
  expect(Object.keys(messages.Legal.privacy.sections.data.rows)).toEqual([...DATA_KINDS])
})
