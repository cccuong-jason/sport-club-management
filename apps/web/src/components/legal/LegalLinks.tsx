import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { legalState, type LegalState } from '@/lib/legal'

/** The two links as they stand in a list of links. Nothing while the pages are not open (lib/legal.ts). */
export async function LegalLinks({ state = legalState() }: { state?: LegalState }) {
  if (state === 'hidden') return null
  const [t, locale] = await Promise.all([getTranslations('Legal'), getLocale()])
  return (
    <>
      <a href={`/${locale}/privacy`}>{t('privacy.title')}</a>
      <a href={`/${locale}/terms`}>{t('terms.title')}</a>
    </>
  )
}

/** The same two links on the account page, as one quiet line. */
export async function LegalLine({ state = legalState() }: { state?: LegalState }) {
  if (state === 'hidden') return null
  const [t, links] = await Promise.all([getTranslations('Legal'), LegalLinks({ state })])
  return (
    <nav className="legal-line" aria-label={t('links')}>
      {links}
    </nav>
  )
}

/** Under the form of a new account: what to read first. It opens beside the form, which keeps what was typed. */
export async function LegalNote({ state = legalState() }: { state?: LegalState }) {
  if (state === 'hidden') return null
  const [t, locale] = await Promise.all([getTranslations('Legal'), getLocale()])
  const link = (page: string) =>
    function NoteLink(words: ReactNode) {
      return (
        <a href={`/${locale}/${page}`} target="_blank" rel="noopener">
          {words}
        </a>
      )
    }
  return (
    <p className="legal-note">
      {t.rich('signUp', { terms: link('terms'), privacy: link('privacy') })}
    </p>
  )
}
