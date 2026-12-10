/**
 * Every SeoPages message key core produces exists in both web catalogs with the same ICU
 * arguments, and each argument is a param core supplies or one the web adds (brand, province).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GeneratedNameLabel, PROVINCE_IDS, sourceKind } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  areaMessages,
  attributionOf,
  venueMessages,
  WEB_SUPPLIED_PARAMS,
} from '../../src/seo/domain'

const MESSAGES_DIR = join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'src', 'messages')

function catalog(locale: 'en' | 'vi'): Record<string, unknown> {
  return JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Record<
    string,
    unknown
  >
}

function lookup(cat: Record<string, unknown>, key: string): string | undefined {
  const v = key
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      cat,
    )
  return typeof v === 'string' ? v : undefined
}

function icuArguments(message: string): Set<string> {
  return new Set([...message.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!))
}

const catalogs = { en: catalog('en'), vi: catalog('vi') }

function produced() {
  const out = [
    venueMessages({ name: 'N', nameLabel: null }, 1),
    ...GeneratedNameLabel.shape.key.options.map((key) =>
      venueMessages({ name: '', nameLabel: { key, params: { place: 'P' } } }, 2),
    ),
    areaMessages('province', null, 3, 1),
    areaMessages('ward', 'W', 3, 2),
  ]
  return out.flatMap((m) => [m.title, m.description])
}

describe('SeoPages messages', () => {
  test.each(['en', 'vi'] as const)(
    '%s: every produced key exists; arguments are supplied',
    (locale) => {
      for (const ref of produced()) {
        const msg = lookup(catalogs[locale], ref.key)
        expect(msg, ref.key).toBeTypeOf('string')
        const supplied = new Set([...Object.keys(ref.params), ...WEB_SUPPLIED_PARAMS])
        for (const arg of icuArguments(msg!))
          expect(supplied.has(arg), `${ref.key}: {${arg}}`).toBe(true)
      }
    },
  )

  test('both catalogs use the same arguments per key', () => {
    for (const ref of produced()) {
      expect(icuArguments(lookup(catalogs.vi, ref.key)!), ref.key).toEqual(
        icuArguments(lookup(catalogs.en, ref.key)!),
      )
    }
  })

  test('labels for every source kind, province and trust status', () => {
    for (const locale of ['en', 'vi'] as const) {
      for (const a of attributionOf(
        sourceKind.options.map((source) => ({ source, sourceRef: 'x' })),
      )) {
        expect(lookup(catalogs[locale], a.labelKey), a.labelKey).toBeTypeOf('string')
      }
      for (const id of PROVINCE_IDS)
        expect(lookup(catalogs[locale], `SeoPages.provinces.${id}`), id).toBeTypeOf('string')
      for (const t of ['verified', 'corroborated', 'single_source', 'conflicting']) {
        expect(lookup(catalogs[locale], `SeoPages.trust.${t}`), t).toBeTypeOf('string')
      }
    }
  })
})
