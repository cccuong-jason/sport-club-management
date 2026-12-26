import { VenueClaimStatus, sourceKind } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  ACTIVE_CLAIM,
  CLAIM_TRANSITIONS,
  DEFAULT_VENUE_VERIFICATION_CONFIG as CFG,
  VerificationError,
  assertClaimTransition,
  canTransitionClaim,
  claimContact,
  codeAttemptRefusal,
  codeExpiresAt,
  codeIssueRefusal,
  formatCode,
  isAbandonedClaim,
  isActiveClaim,
  maskDestination,
  statusAfterCorrectCode,
  type CodeIssueState,
  type CodeState,
} from '../../src/venue-verification/domain'

const NOW = new Date('2026-12-03T05:00:00Z')
const MIN = 60_000
const H = 3_600_000

describe('claimContact', () => {
  const phone = (
    source: (typeof sourceKind.options)[number],
    value: unknown,
    more: { sourceRef?: string; observedAt?: Date; origin?: string } = {},
  ) => ({
    field: 'phone' as const,
    factKey: '',
    value,
    source,
    sourceRef: more.sourceRef ?? `${source}-1`,
    observedAt: more.observedAt ?? NOW,
    origin: more.origin ?? null,
  })
  const A = '+84912345678'
  const B = '+84987654321'

  test('only the allowed source kinds back a number; a new kind is refused', () => {
    const allowed = sourceKind.options.filter((s) => claimContact([phone(s, A)], NOW) !== null)
    expect(allowed).toEqual(['google_places'])
    expect(claimContact([phone('a_new_kind' as 'osm', A)], NOW)).toBeNull()
    expect(claimContact([], NOW)).toBeNull()
  })

  test('other sources neither add a number nor outvote the allowed one', () => {
    const others = sourceKind.options.filter((s) => s !== 'google_places')
    expect(claimContact([phone('google_places', A), ...others.map((s) => phone(s, B))], NOW)).toBe(
      A,
    )
  })

  test('the number is normalised; a landline gets none', () => {
    expect(claimContact([phone('google_places', '0912 345 678')], NOW)).toBe(A)
    expect(claimContact([phone('google_places', '+842838123456')], NOW)).toBeNull()
  })

  test('a source counts with its newest number, and not at all on probation', () => {
    const old = phone('google_places', A, { observedAt: new Date(NOW.getTime() - H) })
    expect(claimContact([old, phone('google_places', B)], NOW)).toBe(B)
    const onProbation = phone('google_places', A, { origin: 'places' })
    expect(claimContact([onProbation], NOW, new Set(['places']))).toBeNull()
    expect(claimContact([onProbation], NOW)).toBe(A)
  })
})

describe('claim transitions', () => {
  test('table', () => {
    expect(canTransitionClaim('pending_code', 'verified')).toBe(true)
    expect(canTransitionClaim('pending_code', 'under_review')).toBe(true)
    expect(canTransitionClaim('under_review', 'verified')).toBe(true)
    expect(canTransitionClaim('under_review', 'rejected')).toBe(true)
    expect(canTransitionClaim('verified', 'revoked')).toBe(true)
    expect(canTransitionClaim('verified', 'pending_code')).toBe(false)
    expect(canTransitionClaim('verified', 'under_review')).toBe(false)
    for (const t of ['rejected', 'revoked', 'expired'] as const) {
      for (const to of VenueClaimStatus.options) expect(canTransitionClaim(t, to)).toBe(false)
    }
  })

  test('assert refuses with the given code', () => {
    expect(() => assertClaimTransition('revoked', 'revoked', 'claim_not_revocable')).toThrowError(
      expect.objectContaining({ problemCode: 'claim_not_revocable' }),
    )
    expect(() => assertClaimTransition('verified', 'revoked', 'claim_not_revocable')).not.toThrow()
  })

  test('active statuses', () => {
    expect(ACTIVE_CLAIM).toEqual(['pending_code', 'verified', 'under_review'])
    for (const s of VenueClaimStatus.options)
      expect(isActiveClaim(s)).toBe(ACTIVE_CLAIM.includes(s))
  })

  test('property: random walks only take listed transitions and terminals absorb', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...VenueClaimStatus.options), { maxLength: 30 }),
        (steps) => {
          let s: VenueClaimStatus = 'pending_code'
          for (const to of steps) {
            if (canTransitionClaim(s, to)) {
              expect(CLAIM_TRANSITIONS[s]).toContain(to)
              s = to
            }
          }
          expect(VenueClaimStatus.options).toContain(s)
          if (['rejected', 'revoked', 'expired'].includes(s))
            expect(CLAIM_TRANSITIONS[s]).toEqual([])
        },
      ),
    )
  })
})

describe('code attempts', () => {
  const ok: CodeState = {
    status: 'pending_code',
    codeExpiresAt: new Date(NOW.getTime() + MIN),
    codeAttempts: 0,
    hasCode: true,
  }
  test('allowed', () => expect(codeAttemptRefusal(ok, NOW)).toBeNull())
  test('not pending', () => {
    for (const s of ['verified', 'under_review', 'rejected', 'revoked', 'expired'] as const) {
      expect(codeAttemptRefusal({ ...ok, status: s }, NOW)).toBe('claim_not_pending')
    }
    expect(codeAttemptRefusal({ ...ok, hasCode: false }, NOW)).toBe('claim_not_pending')
  })
  test('exhausted before expired', () => {
    expect(
      codeAttemptRefusal({ ...ok, codeAttempts: CFG.claim.maxCodeAttempts - 1 }, NOW),
    ).toBeNull()
    expect(codeAttemptRefusal({ ...ok, codeAttempts: CFG.claim.maxCodeAttempts }, NOW)).toBe(
      'claim_attempts_exhausted',
    )
    expect(codeAttemptRefusal({ ...ok, codeAttempts: 99, codeExpiresAt: new Date(0) }, NOW)).toBe(
      'claim_attempts_exhausted',
    )
  })
  test('expiry is exclusive at the exact instant', () => {
    expect(
      codeAttemptRefusal({ ...ok, codeExpiresAt: new Date(NOW.getTime() + 1) }, NOW),
    ).toBeNull()
    expect(codeAttemptRefusal({ ...ok, codeExpiresAt: NOW }, NOW)).toBe('claim_code_expired')
    expect(codeAttemptRefusal({ ...ok, codeExpiresAt: null }, NOW)).toBe('claim_code_expired')
  })
  test('code lifetime', () => {
    expect(codeExpiresAt(NOW).getTime() - NOW.getTime()).toBe(15 * MIN)
  })
})

describe('correct code', () => {
  test('verified without competition, review with an owner or a reviewed claim', () => {
    expect(statusAfterCorrectCode([])).toBe('verified')
    expect(statusAfterCorrectCode([{ status: 'pending_code' }])).toBe('verified')
    expect(statusAfterCorrectCode([{ status: 'verified' }])).toBe('under_review')
    expect(statusAfterCorrectCode([{ status: 'under_review' }])).toBe('under_review')
    expect(statusAfterCorrectCode([{ status: 'revoked' }, { status: 'rejected' }])).toBe('verified')
  })
})

describe('code issue limits', () => {
  const fresh: CodeIssueState = {
    existing: null,
    venueCodesLastDay: 0,
    userCodesLastDay: 0,
    userActiveClaimsElsewhere: 0,
  }
  test('first code', () => expect(codeIssueRefusal(fresh)).toBeNull())
  test('resend while pending', () =>
    expect(
      codeIssueRefusal({ ...fresh, existing: { status: 'pending_code', codesSent: 2 } }),
    ).toBeNull())
  test('active claim exists', () => {
    expect(codeIssueRefusal({ ...fresh, existing: { status: 'verified', codesSent: 1 } })).toBe(
      'claim_active_exists',
    )
    expect(codeIssueRefusal({ ...fresh, existing: { status: 'under_review', codesSent: 1 } })).toBe(
      'claim_active_exists',
    )
  })
  test('per-claim resend cap', () =>
    expect(codeIssueRefusal({ ...fresh, existing: { status: 'pending_code', codesSent: 3 } })).toBe(
      'claim_rate_limited',
    ))
  test('per-venue and per-user daily caps (exact boundary)', () => {
    expect(codeIssueRefusal({ ...fresh, venueCodesLastDay: 4 })).toBeNull()
    expect(codeIssueRefusal({ ...fresh, venueCodesLastDay: 5 })).toBe('claim_rate_limited')
    expect(codeIssueRefusal({ ...fresh, userCodesLastDay: 4 })).toBeNull()
    expect(codeIssueRefusal({ ...fresh, userCodesLastDay: 5 })).toBe('claim_rate_limited')
  })
  test('active claims per user (new claims only)', () => {
    expect(codeIssueRefusal({ ...fresh, userActiveClaimsElsewhere: 2 })).toBeNull()
    expect(codeIssueRefusal({ ...fresh, userActiveClaimsElsewhere: 3 })).toBe('claim_rate_limited')
    expect(
      codeIssueRefusal({
        ...fresh,
        userActiveClaimsElsewhere: 3,
        existing: { status: 'pending_code', codesSent: 1 },
      }),
    ).toBeNull()
  })
})

describe('abandoned claims', () => {
  const pending = {
    status: 'pending_code' as const,
    codeExpiresAt: NOW,
    createdAt: new Date(NOW.getTime() - H),
  }
  test('exactly 24 h after the code expired', () => {
    expect(isAbandonedClaim(pending, new Date(NOW.getTime() + 24 * H - 1))).toBe(false)
    expect(isAbandonedClaim(pending, new Date(NOW.getTime() + 24 * H))).toBe(true)
  })
  test('falls back to the creation time, ignores other statuses', () => {
    expect(
      isAbandonedClaim({ ...pending, codeExpiresAt: null }, new Date(NOW.getTime() + 23 * H)),
    ).toBe(true)
    expect(
      isAbandonedClaim({ ...pending, status: 'verified' }, new Date(NOW.getTime() + 99 * H)),
    ).toBe(false)
  })
})

describe('helpers', () => {
  test('mask', () => {
    expect(maskDestination('+84912345678')).toBe('+84******678')
    expect(maskDestination('84912345678')).toBe('84******678')
    expect(maskDestination('+8412')).toBe('*****')
    expect(maskDestination('+841234')).toBe('+84*234')
  })
  test('property: masks keep the length and hide the middle', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\+[1-9]\d{7,14}$/), (p) => {
        const m = maskDestination(p)
        expect(m).toHaveLength(p.length)
        expect(m.slice(-3)).toBe(p.slice(-3))
        expect(m.slice(3, -3)).toMatch(/^\*+$/)
      }),
    )
  })
  test('code format', () => {
    expect(formatCode(0)).toBe('000000')
    expect(formatCode(42)).toBe('000042')
    expect(formatCode(999_999)).toBe('999999')
    for (const bad of [-1, 1_000_000, 1.5, Number.NaN])
      expect(() => formatCode(bad)).toThrow(RangeError)
  })
  test('errors are VerificationErrors', () => {
    expect(new VerificationError('claim_rate_limited').code).toBe('too_many_requests')
  })
})
