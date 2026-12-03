import { readFileSync } from 'node:fs'
import { InquiryTemplateId, VenueVerificationProblemCode } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  CLAIM_CODE_TEMPLATE,
  INQUIRY_TEMPLATES,
  VerificationError,
  assertTemplateChannel,
  inquiryParams,
  inquiryTemplate,
  templateKey,
  verificationProblemClass,
} from '../../src/venue-verification/domain'

// The catalogs are read as data (core never imports apps/*).
const catalog = (lang: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../apps/web/src/messages/${lang}.json`, import.meta.url),
      'utf8',
    ),
  )
const vi = catalog('vi')
const en = catalog('en')

const lookup = (catalog: unknown, key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalog)

describe('templates', () => {
  test('every template id of the contract has a current version', () => {
    for (const id of InquiryTemplateId.options) {
      const t = inquiryTemplate(id)
      expect(t.version).toBe(INQUIRY_TEMPLATES[id].current)
      expect(t.params.length).toBeGreaterThan(0)
    }
  })

  test('every message key exists in both catalogs with the same params', () => {
    const keys = [
      ...InquiryTemplateId.options.flatMap((id) =>
        Object.values(INQUIRY_TEMPLATES[id].versions).map((v) => ({
          key: v.messageKey,
          params: v.params,
        })),
      ),
      { key: CLAIM_CODE_TEMPLATE.messageKey, params: CLAIM_CODE_TEMPLATE.params },
    ]
    for (const { key, params } of keys) {
      for (const catalog of [vi, en]) {
        const text = lookup(catalog, key)
        expect(typeof text, key).toBe('string')
        for (const p of params) expect(text as string).toContain(`{${p}}`)
      }
    }
  })

  test('unknown versions throw', () => {
    expect(() => inquiryTemplate('venue_confirm_details', 99)).toThrow(/venue_confirm_details@v99/)
  })

  test('params carry the venue name only, truncated', () => {
    expect(inquiryParams('venue_confirm_status', { name: 'Pitch A' })).toEqual({
      venueName: 'Pitch A',
    })
    expect(
      inquiryParams('venue_confirm_details', { name: 'x'.repeat(400) }).venueName,
    ).toHaveLength(300)
  })

  test('channel check', () => {
    expect(assertTemplateChannel('venue_confirm_details', 'zalo').version).toBe(1)
    expect(assertTemplateChannel('venue_confirm_details', 'sms').version).toBe(1)
    const original = INQUIRY_TEMPLATES.venue_confirm_status.versions[1]!
    INQUIRY_TEMPLATES.venue_confirm_status.versions[1] = { ...original, channels: ['zalo'] }
    try {
      expect(() => assertTemplateChannel('venue_confirm_status', 'sms')).toThrowError(
        expect.objectContaining({
          problemCode: 'template_not_for_channel',
          code: 'validation_failed',
        }),
      )
    } finally {
      INQUIRY_TEMPLATES.venue_confirm_status.versions[1] = original
    }
  })

  test('template key', () => {
    expect(templateKey('venue_claim_code', 1)).toBe('venue_claim_code@v1')
  })
})

describe('VerificationError', () => {
  test('every problem code maps to a generic class', () => {
    const allowed = [
      'validation_failed',
      'forbidden',
      'not_found',
      'conflict',
      'too_many_requests',
      'unavailable',
    ]
    for (const code of VenueVerificationProblemCode.options) {
      const e = new VerificationError(code)
      expect(e.problemCode).toBe(code)
      expect(e.code).toBe(verificationProblemClass(code))
      expect(allowed).toContain(e.code)
      expect(e.message).toBe(code)
      expect(e.name).toBe('VerificationError')
    }
  })

  test('rate limits are 429-class, provider problems 503-class', () => {
    expect(verificationProblemClass('claim_rate_limited')).toBe('too_many_requests')
    expect(verificationProblemClass('report_rate_limited')).toBe('too_many_requests')
    expect(verificationProblemClass('messenger_unavailable')).toBe('unavailable')
    expect(verificationProblemClass('claims_not_configured')).toBe('unavailable')
    expect(verificationProblemClass('claim_code_invalid')).toBe('forbidden')
  })
})
