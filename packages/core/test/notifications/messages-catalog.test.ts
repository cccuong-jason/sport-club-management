/**
 * Every message key a rule produces exists in both web catalogs, and every
 * argument a message uses is a param the rule supplies (a missing ICU value
 * renders as an error in next-intl).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DomainEventCode, DomainEventParams, isSilentEventCode } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { CHANNEL_POLICY, ruleFor, RULE_MESSAGE_KEYS } from '../../src/notifications/domain'
import { renderSms, smsTemplateKeys } from '../../src/sms/domain'
import { GUEST, HOST, names, parties, SAMPLE_PARAMS } from './fixtures'

const MESSAGES_DIR = join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'src', 'messages')

function catalog(locale: 'en' | 'vi'): Record<string, string> {
  const all = JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as {
    Notifications: { messages: Record<string, string> }
  }
  return all.Notifications.messages
}

/** Argument names in an ICU message: `{name}`, `{name, select, ...}`, `{name, plural, ...}`. */
function icuArguments(message: string): Set<string> {
  return new Set([...message.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!))
}

const catalogs = { en: catalog('en'), vi: catalog('vi') }

/** Every (key, params) a rule can produce for the sample events, both sides of a match. */
function produced(): { key: string; params: Record<string, unknown> }[] {
  const out: { key: string; params: Record<string, unknown> }[] = []
  for (const code of DomainEventCode.options) {
    if (isSilentEventCode(code)) continue
    const variants: unknown[] =
      code === 'match.result_confirmed'
        ? ['played', 'no_show_host', 'no_show_guest'].map((outcome) => ({
            ...parties,
            outcome,
            hostScore: outcome === 'played' ? 2 : null,
            guestScore: outcome === 'played' ? 1 : null,
          }))
        : [SAMPLE_PARAMS[code]]
    for (const raw of variants) {
      const p = DomainEventParams[code].parse(raw)
      const r = ruleFor(code)
      for (const club of [HOST, GUEST]) {
        for (const attendance of ['going', 'pending'] as const) {
          out.push({
            key: r.messageKey(p as never, club, attendance),
            params: r.params(p as never, club, names),
          })
        }
      }
    }
  }
  out.push({ key: 'digest', params: { count: 3, category: 'matches' } })
  return out
}

describe('message catalogs', () => {
  test('the argument parser finds plain, select and nested arguments', () => {
    expect([
      ...icuArguments('{a} {b, select, 1 {x {c}} other {}} {n, plural, other {# y}}'),
    ]).toEqual(['a', 'b', 'c', 'n'])
  })

  test.each(['en', 'vi'] as const)('%s has every rule message key', (locale) => {
    for (const key of RULE_MESSAGE_KEYS) expect(catalogs[locale][key], key).toBeTypeOf('string')
  })

  test.each(['en', 'vi'] as const)('%s messages only use params the rules supply', (locale) => {
    for (const { key, params } of produced()) {
      for (const arg of icuArguments(catalogs[locale][key]!)) {
        expect(Object.keys(params), `${locale}.${key} uses {${arg}}`).toContain(arg)
      }
    }
  })

  test('every SMS template renders from what the rules produce (critical keys only)', () => {
    const templated = new Set(smsTemplateKeys())
    const seen = new Set<string>()
    for (const { key, params } of produced()) {
      if (!templated.has(key)) continue
      seen.add(key)
      const r = renderSms(key, params as Record<string, string | number>)
      expect(r, key).toMatchObject({ ok: true, segments: 1 })
    }
    const critical = Object.entries(CHANNEL_POLICY)
      .filter(([, p]) => p.sms)
      .map(([k]) => k)
    expect([...seen].sort()).toEqual(critical.sort())
  })
})
