import { readdirSync, readFileSync } from 'node:fs'
import {
  ClaimDecisionReason,
  ClaimRevokeReason,
  InquiryChannel,
  InquiryStatus,
  InquiryTemplateId,
  MessageChannel,
  VenueClaimStatus,
  VenueReportHoldReason,
  VenueReportKind,
  VenueReportOutcome,
  VenueReportStatus,
  VerificationEventKind,
  sourceKind,
} from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { uuidv7, uuidv7Time } from '../../src/db/uuidv7'
import { DEFAULT_VENUE_TRUTH_CONFIG } from '../../src/venue-truth/domain'
import { REPORT_FIELD } from '../../src/venue-verification/domain'

describe('uuidv7', () => {
  test('format, version and variant', () => {
    const id = uuidv7(Date.UTC(2026, 11, 3))
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(uuidv7Time(id)).toBe(Date.UTC(2026, 11, 3))
  })
  test('property: ids sort by creation time (strictly increasing in one process)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 2, maxLength: 200 }),
        (gaps) => {
          let t = Date.UTC(2030, 0, 1)
          const ids = gaps.map((g) => uuidv7((t += g)))
          for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true)
        },
      ),
    )
  })
  test('more than 4096 ids in one millisecond stay ordered', () => {
    const t = Date.UTC(2031, 0, 1)
    const ids = Array.from({ length: 5000 }, () => uuidv7(t))
    expect(new Set(ids).size).toBe(5000)
    expect([...ids].sort()).toEqual(ids)
  })
  test('a clock going backwards does not break the order', () => {
    const a = uuidv7(Date.UTC(2032, 0, 2))
    const b = uuidv7(Date.UTC(2032, 0, 1))
    expect(b > a).toBe(true)
  })
})

/*
 * Database enums are text + CHECK built from the contract's Zod enums. If someone changes
 * a Zod enum without generating a migration, the CHECK in the migrations no longer lists
 * the same values: this test catches that drift.
 */
const MIGRATIONS = new URL('../../drizzle/', import.meta.url)
const allSql = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(new URL(f, MIGRATIONS), 'utf8'))
  .join('\n')

/** Values of the last CHECK named `name` in the migrations: `col in ('a', 'b')`. */
function checkValues(name: string, column: string): string[] {
  // A CHECK may span lines; it ends at the next constraint or the end of the table, or at the
  // end of an `ALTER TABLE ... ADD CONSTRAINT` statement in a later migration (the last wins).
  const re = new RegExp(
    `CONSTRAINT "${name}" CHECK \\(([\\s\\S]*?)\\)(?=,\\n\\tCONSTRAINT|\\n\\);|;)`,
    'g',
  )
  const matches = [...allSql.matchAll(re)]
  expect(matches.length, name).toBeGreaterThan(0)
  const body = matches[matches.length - 1]![1]!
  const m = new RegExp(`"${column}" in \\(([^)]*)\\)`).exec(body)
  expect(m, `${name}: ${column}`).not.toBeNull()
  return [...m![1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!)
}

describe('enum parity: contract <-> database CHECKs', () => {
  const cases: [string, string, readonly string[]][] = [
    ['venue_inquiries_channel_ck', 'channel', InquiryChannel.options],
    ['venue_inquiries_status_ck', 'status', InquiryStatus.options],
    ['venue_inquiries_template_ck', 'template_id', InquiryTemplateId.options],
    ['venue_claims_status_ck', 'status', VenueClaimStatus.options],
    ['venue_claims_channel_ck', 'channel', MessageChannel.options],
    ['venue_claims_decision_reason_ck', 'decision_reason', ClaimDecisionReason.options],
    ['venue_claims_revoke_reason_ck', 'revoke_reason', ClaimRevokeReason.options],
    ['venue_reports_kind_ck', 'kind', VenueReportKind.options],
    ['venue_reports_status_ck', 'status', VenueReportStatus.options],
    ['venue_reports_hold_ck', 'hold_reason', VenueReportHoldReason.options],
    ['venue_reports_outcome_ck', 'outcome', VenueReportOutcome.options],
    ['verification_events_kind_ck', 'kind', VerificationEventKind.options],
  ]
  for (const [name, column, values] of cases) {
    test(name, () => expect(checkValues(name, column)).toEqual([...values]))
  }

  test('report kind -> field pairs match REPORT_FIELD', () => {
    const body = /CONSTRAINT "venue_reports_field_ck" CHECK \((.*)\)/.exec(allSql)![1]!
    const pairs = [...body.matchAll(/\('([a-z_]+)', '([a-z_]+)'\)/g)].map((m) => [m[1], m[2]])
    expect(Object.fromEntries(pairs)).toEqual(REPORT_FIELD)
  })

  test('every source kind is in the venue_source_kind enum and has a prior', () => {
    for (const k of sourceKind.options) {
      expect(allSql).toMatch(new RegExp(`'${k}'`))
      expect(DEFAULT_VENUE_TRUTH_CONFIG.sourcePriors[k]).toBeGreaterThan(0)
    }
    expect(DEFAULT_VENUE_TRUTH_CONFIG.verifyingSources).toContain('operator_inquiry')
    expect(DEFAULT_VENUE_TRUTH_CONFIG.verifyingSources).not.toContain('player_report')
  })
})
