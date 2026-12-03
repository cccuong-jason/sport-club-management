import { readFileSync } from 'node:fs'
import { createTranslator } from 'next-intl'

export type Locale = 'vi' | 'en'
type Catalog = Record<string, unknown>

const load = (locale: Locale): Catalog =>
  JSON.parse(readFileSync(new URL(`../src/messages/${locale}.json`, import.meta.url), 'utf8'))

const translators = {
  vi: createTranslator({ locale: 'vi', messages: load('vi') }),
  en: createTranslator({ locale: 'en', messages: load('en') }),
}

/**
 * The message at a dotted key, formatted with next-intl (ICU plurals and selects included).
 * E2E copy comes from here, never from literals in the specs.
 */
export function msg(locale: Locale, key: string, values: Record<string, string | number> = {}) {
  const t = translators[locale] as unknown as (
    k: string,
    v?: Record<string, string | number>,
  ) => string
  return t(key, values)
}

/** Case-insensitive pattern for a message, for headings and labels. */
export function msgRe(locale: Locale, key: string, values?: Record<string, string | number>) {
  return new RegExp(msg(locale, key, values).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
}
