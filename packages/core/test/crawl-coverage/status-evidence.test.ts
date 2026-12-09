import { describe, expect, test } from 'vitest'
import type { ObservationInput } from '@scm/contract'
import { statusEvidence } from '../../src/crawl-coverage/repository/changes'

const o = (field: ObservationInput['field'], evidenceHash?: string): ObservationInput =>
  ({
    field,
    value: field === 'status' ? 'closed' : 'x',
    observedAt: '2026-12-08T00:00:00.000Z',
    fetchedAt: '2026-12-08T00:00:00.000Z',
    evidenceKey: null,
    extractor: 't',
    extractorConfidence: 0.6,
    ...(evidenceHash === undefined ? {} : { evidenceHash }),
  }) as ObservationInput

describe('statusEvidence (ADR 0040)', () => {
  test('the smallest valid hash among status observations, lower-cased', () => {
    const a = 'A'.repeat(64)
    const b = 'b'.repeat(64)
    expect(statusEvidence([o('status', b), o('status', a)])).toBe('a'.repeat(64))
  })

  test('other fields, missing or malformed hashes carry nothing', () => {
    expect(statusEvidence([o('name', 'c'.repeat(64))])).toBeNull()
    expect(statusEvidence([o('status')])).toBeNull()
    expect(statusEvidence([o('status', 'not-a-hash')])).toBeNull()
    expect(statusEvidence([])).toBeNull()
  })
})
