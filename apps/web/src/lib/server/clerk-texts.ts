import 'server-only'
import type { ComponentProps } from 'react'
import type { ClerkProvider } from '@clerk/nextjs'
import { viVN } from '@clerk/localizations/vi-VN'
import { getLocale, getMessages } from 'next-intl/server'

type Texts = { [key: string]: string | Texts | undefined }
export type ClerkTexts = ComponentProps<typeof ClerkProvider>['localization']

/**
 * The parts of Clerk's language pack that its sign-in and sign-up forms read. The rest (organizations,
 * billing, API keys, SSO set-up, the account page) is most of the pack, and no screen here shows it.
 */
const ON_FORMS =
  /^(locale|dates|backButton|dividerText|maintenanceMode|form|footer|signIn|signUp|socialButtons|task|unstable__errors|userProfile\.formButton)/

function onForms(pack: Texts, prefix = ''): Texts {
  const out: Texts = {}
  for (const [key, value] of Object.entries(pack)) {
    if (ON_FORMS.test(prefix + key)) out[key] = value
    else if (key === 'userProfile' && typeof value === 'object')
      out[key] = onForms(value, `${key}.`)
  }
  return out
}

/** `base` with `own` laid over it; a text the pack leaves undefined is left out. */
function lay(base: Texts, own: Texts): Texts {
  const out: Texts = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(own)])) {
    const [a, b] = [base[key], own[key]]
    const nested = typeof a === 'object' || typeof b === 'object'
    const value = nested
      ? lay(typeof a === 'object' ? a : {}, typeof b === 'object' ? b : {})
      : (b ?? a)
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * The words of Clerk's forms in the page's language: Clerk's own pack under our `Clerk` messages, which use
 * Clerk's placeholders (`{{identifier}}`), not ICU. English is built into Clerk, so only our texts go along.
 * Built on the server and passed only by the layouts of the two pages with a form: no other page carries it.
 */
export async function clerkTexts(): Promise<ClerkTexts> {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()])
  const pack = locale === 'vi' ? onForms(viVN as Texts) : {}
  return lay(pack, messages.Clerk) as ClerkTexts
}
