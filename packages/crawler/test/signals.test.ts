import { describe, expect, test } from 'vitest'
import { SIGNAL_CONFIDENCE, detectStatusSignals, strongestSignal } from '../src/signals'
import fixtures from './fixtures/signal-cases.json'

describe('detectStatusSignals', () => {
  test.each(fixtures.cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const got = detectStatusSignals(c.input)
    expect(got.map(({ code, status }) => ({ code, status }))).toEqual(c.expected)
  })

  test('signals carry low confidence and the folded evidence', () => {
    const [s] = detectStatusSignals(fixtures.cases[0]!.input)
    expect(s!.confidence).toBe(SIGNAL_CONFIDENCE)
    expect(s!.confidence).toBeLessThanOrEqual(0.3)
    expect(s!.evidence).toContain('sang nhuong')
  })
})

describe('strongestSignal', () => {
  test('closed wins over temporarily closed; none gives null', () => {
    const temp = {
      code: 'temporary_closure',
      status: 'temporarily_closed' as const,
      evidence: '',
      confidence: 0.3,
    }
    const closed = { ...temp, code: 'closure', status: 'closed' as const }
    expect(strongestSignal([temp, closed])).toBe(closed)
    expect(strongestSignal([temp])).toBe(temp)
    expect(strongestSignal([])).toBeNull()
  })
})
