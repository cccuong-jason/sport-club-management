import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  compareSignals,
  decideClosure,
  DEFAULT_VENUE_TRUTH_CONFIG,
  foldClosureDecisions,
  nextClosureDecision,
  type ClosureSignal,
  type ClosureVerdict,
  type StoredClosureDecision,
} from '../../src/venue-truth/domain'

const NOW = new Date('2026-12-10T00:00:00Z')
const DAY = 86_400_000
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY)
const cfg = DEFAULT_VENUE_TRUTH_CONFIG.closure

let seq = 0
const id = () => `e${String(++seq).padStart(4, '0')}`

/** A closure post in a Facebook group. */
const group = (g: string, d: number, over: Partial<ClosureSignal> = {}): ClosureSignal => ({
  kind: 'closure_hint',
  id: id(),
  at: daysAgo(d),
  source: 'facebook_page',
  sourceRef: `https://www.facebook.com/groups/${g}/posts/${seq}`,
  ...over,
})
const notSeen = (ref: string, d: number): ClosureSignal => ({
  kind: 'not_seen',
  id: id(),
  at: daysAgo(d),
  source: 'osm',
  sourceRef: ref,
})
const contra = (kind: ClosureSignal['kind'], d: number): ClosureSignal => ({
  kind,
  id: id(),
  at: daysAgo(d),
  source: kind === 'checkin' ? 'player_checkin' : 'facebook_page',
  sourceRef: kind === 'checkin' ? 'user:1' : 'https://www.facebook.com/somepitch/posts/1',
})

const decide = (signals: ClosureSignal[], c = cfg) => decideClosure(signals, NOW, c)

describe('decideClosure: the two-witness rule', () => {
  test('two Facebook groups are two witnesses: flagged', () => {
    const v = decide([group('111', 3), group('222', 5)])
    expect(v.possiblyClosed).toBe(true)
    expect(v.witnessWeight).toBe(2)
    expect(v.witnesses.map((w) => [w.family, w.weight])).toEqual([
      ['facebook:group:111', 1],
      ['facebook:group:222', 1],
    ])
    expect(v.contradiction).toBeNull()
  })

  test('one group posting many times is one witness', () => {
    const v = decide([group('111', 1), group('111', 2), group('111', 3), group('111', 4)])
    expect(v.possiblyClosed).toBe(false)
    expect(v.witnessWeight).toBe(1)
    expect(v.witnesses).toHaveLength(1)
    expect(v.witnesses[0]!.signals).toHaveLength(4)
  })

  test('the same text copied into two groups is one witness', () => {
    const hash = 'c'.repeat(64)
    const v = decide([
      group('111', 3, { evidenceHash: hash }),
      group('222', 5, { evidenceHash: hash }),
    ])
    expect(v.possiblyClosed).toBe(false)
    expect(v.witnessWeight).toBe(1)
    // A third group with its own text makes two.
    expect(
      decide([
        ...[group('111', 3, { evidenceHash: hash }), group('222', 5, { evidenceHash: hash })],
        group('333', 2),
      ]).possiblyClosed,
    ).toBe(true)
  })

  test('not_seen weighs half and is never enough on its own', () => {
    expect(decide([notSeen('way/1', 2)]).witnessWeight).toBe(0.5)
    const many = [
      notSeen('way/1', 2),
      notSeen('way/2', 2),
      notSeen('way/3', 3),
      notSeen('way/4', 4),
    ]
    const v = decide(many)
    expect(v.witnessWeight).toBe(2)
    expect(v.possiblyClosed).toBe(false)
    // One closure hint plus not_seen witnesses worth 1: flagged.
    expect(decide([group('111', 1), notSeen('way/1', 2), notSeen('way/2', 2)]).possiblyClosed).toBe(
      true,
    )
    // One closure hint plus one not_seen (1.5): not enough.
    expect(decide([group('111', 1), notSeen('way/1', 2)]).possiblyClosed).toBe(false)
  })

  test('a not_seen of the same family as a closure hint adds nothing; the witness weighs 1', () => {
    const osmHint: ClosureSignal = {
      kind: 'closure_hint',
      id: id(),
      at: daysAgo(2),
      source: 'osm',
      sourceRef: 'way/1',
    }
    const v = decide([osmHint, notSeen('way/1', 1)])
    expect(v.witnesses).toEqual([
      {
        family: 'osm:way/1',
        weight: 1,
        signals: [
          { kind: 'closure_hint', id: osmHint.id, at: osmHint.at.toISOString() },
          expect.objectContaining({ kind: 'not_seen' }),
        ],
      },
    ])
  })
})

describe('decideClosure: window and contradictions', () => {
  test('hints older than the window do not count; the window end is inclusive of now', () => {
    expect(decide([group('111', 61), group('222', 5)]).possiblyClosed).toBe(false)
    expect(decide([group('111', 60), group('222', 5)]).possiblyClosed).toBe(false)
    expect(decide([group('111', 59.9), group('222', 0)]).possiblyClosed).toBe(true)
    // A signal from the future is ignored.
    expect(decide([group('111', -1), group('222', 1)]).possiblyClosed).toBe(false)
  })

  test('the window is configurable', () => {
    const wide = { ...cfg, windowDays: 120 }
    expect(decide([group('111', 90), group('222', 5)], wide).possiblyClosed).toBe(true)
  })

  test.each(['opening_hint', 'checkin', 'confirmed_match', 'verified_open'] as const)(
    'a newer %s voids every older hint',
    (kind) => {
      const c = contra(kind, 2)
      const v = decide([group('111', 5), group('222', 4), c])
      expect(v.possiblyClosed).toBe(false)
      expect(v.witnesses).toEqual([])
      expect(v.contradiction).toEqual({ kind, id: c.id, at: c.at.toISOString() })
    },
  )

  test('hints newer than the contradiction still count', () => {
    const v = decide([group('111', 10), contra('checkin', 8), group('222', 3), group('333', 2)])
    expect(v.possiblyClosed).toBe(true)
    expect(v.witnesses.map((w) => w.family)).toEqual(['facebook:group:222', 'facebook:group:333'])
    expect(v.contradiction).not.toBeNull()
  })

  test('at the same instant the contradiction wins', () => {
    const c = contra('opening_hint', 3)
    expect(decide([group('111', 3), group('222', 3), c]).possiblyClosed).toBe(false)
  })

  test('a contradiction with nothing to void is not reported', () => {
    expect(decide([contra('checkin', 3), group('111', 1)]).contradiction).toBeNull()
    expect(decide([contra('checkin', 3)])).toEqual({
      possiblyClosed: false,
      witnessWeight: 0,
      witnesses: [],
      contradiction: null,
    })
  })

  test('a contradiction outside the window voids nothing', () => {
    expect(decide([contra('checkin', 90), group('111', 3), group('222', 2)]).possiblyClosed).toBe(
      true,
    )
  })

  test('invalid configs are refused', () => {
    expect(() => decide([], { ...cfg, windowDays: 0 })).toThrow(/positive/)
    expect(() => decide([], { ...cfg, minWitnessWeight: -1 })).toThrow(/positive/)
    expect(() => decide([], { ...cfg, notSeenWeight: 1.5 })).toThrow(/0\.\.1/)
    expect(() => decide([], { ...cfg, notSeenWeight: Number.NaN })).toThrow(/0\.\.1/)
  })
})

describe('compareSignals', () => {
  test('time, then kind, then id', () => {
    const a = group('1', 2)
    expect(compareSignals(a, { ...a, at: daysAgo(1) })).toBeLessThan(0)
    expect(compareSignals(a, { ...a, kind: 'not_seen' })).toBeLessThan(0)
    expect(compareSignals({ ...a, kind: 'not_seen' }, a)).toBeGreaterThan(0)
    expect(compareSignals(a, { ...a, id: 'zzz' })).toBeLessThan(0)
    expect(compareSignals({ ...a, id: 'zzz' }, a)).toBeGreaterThan(0)
    expect(compareSignals(a, { ...a })).toBe(0)
  })
})

describe('decideClosure: properties', () => {
  const kinds = fc.constantFrom(
    'closure_hint',
    'not_seen',
    'opening_hint',
    'checkin',
    'confirmed_match',
    'verified_open',
  ) as fc.Arbitrary<ClosureSignal['kind']>
  const signalArb = fc.record({
    kind: kinds,
    id: fc.stringMatching(/^[a-f0-9]{6}$/),
    at: fc.integer({ min: -5, max: 70 }).map(daysAgo),
    source: fc.constantFrom('facebook_page', 'osm', 'web_page') as fc.Arbitrary<
      ClosureSignal['source']
    >,
    sourceRef: fc.constantFrom(
      'https://www.facebook.com/groups/111/posts/1',
      'https://www.facebook.com/groups/222/posts/2',
      'https://www.facebook.com/groups/333/posts/3',
      'https://example.com/a',
      'way/1',
      'way/2',
    ),
    evidenceHash: fc.option(fc.constantFrom('a'.repeat(64), 'b'.repeat(64)), { nil: null }),
  })

  test('one source repeated N times never flips the status', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.constantFrom(
          'https://www.facebook.com/groups/111/posts/',
          'https://www.facebook.com/somepitch/posts/',
          'https://example.com/news/',
        ),
        fc.array(fc.integer({ min: 0, max: 59 }), { minLength: 40, maxLength: 40 }),
        fc.boolean(),
        (n, base, days, withNotSeen) => {
          const signals: ClosureSignal[] = Array.from({ length: n }, (_, i) => ({
            kind: 'closure_hint',
            id: `x${i}`,
            at: daysAgo(days[i]!),
            source: 'facebook_page',
            sourceRef: `${base}${i}`,
          }))
          // Even with the source's not_seen twin (same family), one witness weighs 1.
          if (withNotSeen) signals.push({ ...signals[0]!, kind: 'not_seen', id: 'ns' })
          const v = decide(signals)
          expect(v.possiblyClosed).toBe(false)
          expect(v.witnesses).toHaveLength(1)
        },
      ),
      { numRuns: 200 },
    )
  })

  test('order independence: any permutation gives the same verdict', () => {
    fc.assert(
      fc.property(fc.array(signalArb, { maxLength: 20 }), fc.integer(), (signals, seed) => {
        const shuffled = signals
          .map((s, i) => ({ s, k: Math.sin(seed + i * 104_729) }))
          .sort((a, b) => a.k - b.k)
          .map((x) => x.s)
        expect(decide(shuffled)).toEqual(decide(signals))
        expect(decide([...signals].reverse())).toEqual(decide(signals))
      }),
      { numRuns: 300 },
    )
  })

  test('not_seen alone never flags, however many', () => {
    fc.assert(
      fc.property(
        fc.array(
          signalArb.map((s) => ({ ...s, kind: 'not_seen' as const })),
          { maxLength: 30 },
        ),
        (signals) => {
          expect(decide(signals).possiblyClosed).toBe(false)
        },
      ),
    )
  })

  test('a contradiction newer than every hint always clears', () => {
    fc.assert(
      fc.property(
        fc.array(signalArb, { maxLength: 20 }),
        fc.constantFrom(
          'opening_hint',
          'checkin',
          'confirmed_match',
          'verified_open',
        ) as fc.Arbitrary<ClosureSignal['kind']>,
        (signals, kind) => {
          const newest = Math.max(NOW.getTime() - 59 * DAY, ...signals.map((s) => s.at.getTime()))
          const at = new Date(Math.min(newest, NOW.getTime()))
          const v = decide([...signals, { ...contra(kind, 0), at }])
          expect(v.possiblyClosed).toBe(false)
        },
      ),
    )
  })

  test('adding an independent closure witness never unflags (monotone)', () => {
    fc.assert(
      fc.property(fc.array(signalArb, { maxLength: 15 }), (signals) => {
        const before = decide(signals)
        const extra: ClosureSignal = {
          kind: 'closure_hint',
          id: 'zz-new',
          at: daysAgo(-0),
          source: 'web_page',
          sourceRef: 'https://other-news.example.org/x',
        }
        const after = decide([...signals, extra])
        if (before.possiblyClosed) expect(after.possiblyClosed).toBe(true)
        expect(after.witnessWeight).toBeGreaterThanOrEqual(before.witnessWeight)
      }),
    )
  })
})

describe('nextClosureDecision', () => {
  const verdict = (possiblyClosed: boolean, contradicted = false): ClosureVerdict => ({
    possiblyClosed,
    witnessWeight: possiblyClosed ? 2 : 0,
    witnesses: [],
    contradiction: contradicted ? { kind: 'checkin', id: 'c', at: NOW.toISOString() } : null,
  })

  test('no change, no decision', () => {
    expect(nextClosureDecision(null, verdict(false))).toBeNull()
    expect(nextClosureDecision({ possiblyClosed: true }, verdict(true))).toBeNull()
    expect(nextClosureDecision({ possiblyClosed: false }, verdict(false, true))).toBeNull()
  })

  test('flag, clear by contradiction, clear by lapse', () => {
    expect(nextClosureDecision(null, verdict(true))).toEqual({
      outcome: 'possibly_closed',
      reason: 'closure_hints',
    })
    expect(nextClosureDecision({ possiblyClosed: true }, verdict(false, true))).toEqual({
      outcome: 'cleared',
      reason: 'contradicted',
    })
    expect(nextClosureDecision({ possiblyClosed: true }, verdict(false))).toEqual({
      outcome: 'cleared',
      reason: 'lapsed',
    })
  })
})

describe('foldClosureDecisions', () => {
  const d = (
    id: string,
    venueId: string,
    outcome: StoredClosureDecision['outcome'],
    day: number,
  ) => ({
    id,
    venueId,
    outcome,
    decidedAt: daysAgo(day),
  })

  test('the latest decision per venue, by id; since only while flagged', () => {
    const log = [
      d('0003', 'b', 'possibly_closed', 3),
      d('0001', 'a', 'possibly_closed', 9),
      d('0004', 'a', 'cleared', 2),
      d('0002', 'b', 'cleared', 5),
    ]
    expect(foldClosureDecisions(log)).toEqual([
      { venueId: 'a', possiblyClosed: false, since: null, lastDecisionId: '0004' },
      { venueId: 'b', possiblyClosed: true, since: daysAgo(3), lastDecisionId: '0003' },
    ])
    expect(foldClosureDecisions([])).toEqual([])
  })

  test('property: the fold does not depend on the log order and equals the max-id decision', () => {
    const entry = fc.record({
      id: fc.stringMatching(/^[0-9a-f]{8}$/),
      venueId: fc.constantFrom('a', 'b', 'c'),
      outcome: fc.constantFrom('possibly_closed', 'cleared') as fc.Arbitrary<
        StoredClosureDecision['outcome']
      >,
      decidedAt: fc.integer({ min: 0, max: 50 }).map(daysAgo),
    })
    fc.assert(
      fc.property(fc.uniqueArray(entry, { selector: (e) => e.id, maxLength: 20 }), (log) => {
        const folded = foldClosureDecisions(log)
        expect(foldClosureDecisions([...log].reverse())).toEqual(folded)
        for (const s of folded) {
          const mine = log.filter((e) => e.venueId === s.venueId)
          const last = mine.reduce((m, e) => (e.id > m.id ? e : m))
          expect(s.lastDecisionId).toBe(last.id)
          expect(s.possiblyClosed).toBe(last.outcome === 'possibly_closed')
        }
        expect(folded.map((s) => s.venueId)).toEqual([...new Set(log.map((e) => e.venueId))].sort())
      }),
    )
  })
})
