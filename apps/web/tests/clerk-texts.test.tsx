import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { enUS } from '@clerk/localizations/en-US'
import en from '@/messages/en.json'
import viMessages from '@/messages/vi.json'
import { hasVietnamese } from '../../../tooling/vietnamese.mjs'

const page = vi.hoisted(() => ({ locale: 'vi', messages: {} as Record<string, unknown> }))

vi.mock('server-only', () => ({}))
vi.mock('@clerk/nextjs', () => ({ ClerkProvider: () => null }))
vi.mock('next-intl', () => ({ NextIntlClientProvider: () => null }))
vi.mock('next-intl/server', () => ({
  getLocale: async () => page.locale,
  getMessages: async () => page.messages,
}))

import { AppProviders } from '@/components/providers/AppProviders'
import { clerkTexts } from '@/lib/server/clerk-texts'

type Tree = { [key: string]: string | Tree | undefined }

/** Every text by its dotted key; one the pack leaves undefined is listed too. */
function leaves(tree: Tree, prefix = '', out = new Map<string, string | undefined>()) {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'object') leaves(value, `${prefix}${key}.`, out)
    else out.set(prefix + key, value)
  }
  return out
}
const placeholders = (text = '') => [...new Set(text.match(/\{\{[^}]*\}\}/g))].sort()

function open(locale: 'vi' | 'en') {
  page.locale = locale
  page.messages = locale === 'vi' ? viMessages : en
}
const texts = async () => leaves((await clerkTexts()) as Tree)
const clerkEnglish = leaves(enUS as Tree)

beforeEach(() => open('vi'))

describe("the words of Clerk's forms", () => {
  test('on /vi no text a form can show is left in English', async () => {
    const shown = await texts()
    // Not on a form of this app: organizations, company domains, API keys, crypto wallets, avatars.
    const elsewhere = /rganization|apiKey|api_key|seats|sso_bypass_domain|web3|Web3|avatar/
    const left = [...clerkEnglish]
      .filter(
        ([key, english]) => /^(signIn|signUp|form|task|unstable__errors)/.test(key) && english,
      )
      .filter(([key]) => !elsewhere.test(key) && !shown.get(key))
      .map(([key]) => key)
    expect(left).toEqual([])
  })

  test('on /vi our wording replaces the pack, and the pack fills the rest', async () => {
    const shown = await texts()
    expect(shown.get('locale')).toBe('vi-VN')
    expect(shown.get('signIn.password.title')).toBe(viMessages.Clerk.signIn.password.title)
    expect(shown.get('unstable__errors.form_code_incorrect')).toBe(
      viMessages.Clerk.unstable__errors.form_code_incorrect,
    )
    // Only in the pack.
    expect(hasVietnamese(shown.get('signIn.start.title') ?? '')).toBe(true)
  })

  test('on /en the forms are English', async () => {
    open('en')
    const shown = await texts()
    expect([...shown].filter(([, text]) => hasVietnamese(text ?? ''))).toEqual([])
    expect(shown.get('signIn.password.title')).toBe('Enter your password')
  })

  test('the pack parts no form reads stay on the server', async () => {
    const keys = Object.keys((await clerkTexts()) as Tree)
    expect(keys).not.toContain('billing')
    expect(keys).not.toContain('configureSSO')
    expect(keys).not.toContain('organizationProfile')
  })

  test('every text of ours is one Clerk knows, with placeholders Clerk fills', () => {
    for (const messages of [viMessages, en]) {
      for (const [key, text] of leaves(messages.Clerk)) {
        // Error codes come from Clerk's API; the pack does not list them all.
        if (!key.startsWith('unstable__errors.')) expect(clerkEnglish.has(key), key).toBe(true)
        const known = placeholders(clerkEnglish.get(key))
        expect(
          placeholders(text).filter((p) => !known.includes(p)),
          key,
        ).toEqual([])
      }
    }
  })
})

describe('AppProviders', () => {
  /** The props of the element whose props have `name`, looking down through `children`. */
  function propsWith(node: ReactNode, name: string): Record<string, unknown> | undefined {
    if (!isValidElement(node)) return undefined
    const { props } = node as ReactElement<Record<string, unknown> & { children?: ReactNode }>
    return name in props ? props : propsWith(props.children, name)
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_example')
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_example')
    return () => vi.unstubAllEnvs()
  })

  test("a page without a form carries none of Clerk's words", async () => {
    const tree = await AppProviders({ children: null })
    expect(propsWith(tree, 'localization')?.localization).toBeUndefined()
    const messages = propsWith(tree, 'messages')?.messages as Record<string, unknown>
    expect(messages.Clerk).toBeUndefined()
    expect(messages.Common).toEqual(viMessages.Common)
  })

  test('a page with a form hands them to Clerk', async () => {
    const own = await clerkTexts()
    const tree = await AppProviders({ children: null, clerkTexts: own })
    expect(propsWith(tree, 'localization')?.localization).toBe(own)
  })
})
