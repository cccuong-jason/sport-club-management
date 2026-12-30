import { describe, expect, test } from 'vitest'
import type { SourceKind } from '@scm/contract'
import {
  computeVenueTruth,
  DEFAULT_VENUE_TRUTH_CONFIG,
  groupIndependent,
  sourceFamily,
  type VenueObservation,
} from '../../src/venue-truth/domain'

/*
 * Overture's Places in the truth of a venue (ADR 0073): one origin whoever is behind a record,
 * and only ever a filler of gaps.
 */

const NOW = new Date('2026-12-31T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)
const STATE = { phoneUnreachableCount: 0 }
const PHONE_A = '+84900000001'
const PHONE_B = '+84900000002'

const obs = (
  source: SourceKind,
  field: VenueObservation['field'],
  value: unknown,
  over: Partial<VenueObservation> = {},
): VenueObservation => ({
  source,
  sourceRef:
    source === 'overture'
      ? '00000000-0000-4000-8000-000000000001'
      : source === 'facebook_page'
        ? 'https://www.facebook.com/lotuscourts'
        : source === 'directory_site'
          ? 'https://directory.example/lotus'
          : 'way/1',
  field,
  value,
  factKey: '',
  observedAt: daysAgo(10),
  extractorConfidence: 0.9,
  origin: source,
  ...over,
})
const truth = (list: VenueObservation[], probation: string[] = []) =>
  computeVenueTruth(list, { ...STATE, sources: { probationOrigins: new Set(probation) } }, NOW)
const fact = (t: ReturnType<typeof truth>, field: string) => t.facts.find((f) => f.field === field)
const verdict = (t: ReturnType<typeof truth>, field: string) =>
  t.verdicts.find((v) => v.field === field)

describe('one origin', () => {
  test('every record is the same family, and it joins the Facebook page behind it', () => {
    expect(sourceFamily('overture', 'a')).toBe('overture')
    const o = (ref: string) => ({ source: 'overture' as const, sourceRef: ref })
    const fb = (page: string) => ({
      source: 'facebook_page' as const,
      sourceRef: `https://www.facebook.com/${page}`,
    })
    expect(groupIndependent([o('a'), o('b')])).toHaveLength(1)
    expect(groupIndependent([o('a'), fb('one')])).toHaveLength(1)
    // It never ties two Facebook pages together.
    expect(groupIndependent([fb('one'), o('a'), fb('two')])).toEqual([[0, 1], [2]])
    expect(groupIndependent([o('a'), { source: 'osm', sourceRef: 'way/1' }])).toHaveLength(2)
  })

  test('with a Facebook page it is no second witness; with a directory it is one', () => {
    const withFacebook = truth([
      obs('facebook_page', 'phone', PHONE_A),
      obs('overture', 'phone', PHONE_A),
    ])
    expect(verdict(withFacebook, 'phone')).toMatchObject({ verdict: 'single_source', families: 1 })
    expect(fact(withFacebook, 'phone')).toMatchObject({ supportingSources: 1 })
    const withDirectory = truth([
      obs('directory_site', 'phone', PHONE_A),
      obs('overture', 'phone', PHONE_A),
      obs('overture', 'phone', PHONE_A, { sourceRef: '00000000-0000-4000-8000-000000000002' }),
    ])
    expect(verdict(withDirectory, 'phone')).toMatchObject({ families: 2 })
  })
})

describe('it only fills gaps', () => {
  test('a value another source states stays, however old, and is not in conflict', () => {
    const t = truth([
      obs('osm', 'name', 'San Lotus'),
      obs('directory_site', 'phone', PHONE_A, { observedAt: daysAgo(700) }),
      obs('overture', 'phone', PHONE_B, { extractorConfidence: 1, observedAt: NOW }),
      obs('overture', 'website', 'https://lotus.example/'),
    ])
    expect(fact(t, 'phone')).toMatchObject({
      value: PHONE_A,
      conflicting: false,
      supportingSources: 1,
    })
    expect(verdict(t, 'phone')).toMatchObject({ value: PHONE_A })
    expect(verdict(t, 'phone')!.verdict).not.toBe('conflicting')
    // What nobody else states is filled.
    expect(fact(t, 'website')).toMatchObject({ value: 'https://lotus.example/' })
  })

  test('a similar name or a pin next to theirs does not replace theirs either', () => {
    const pin = { lat: 10.75, lng: 106.75, accuracyM: 20 }
    const t = truth([
      obs('osm', 'name', 'San Bong Lotus', { observedAt: daysAgo(900) }),
      obs('osm', 'location', pin, { observedAt: daysAgo(900) }),
      obs('overture', 'name', 'San bong LOTUS', { observedAt: NOW }),
      obs('overture', 'location', { ...pin, lat: 10.7501 }, { observedAt: NOW }),
    ])
    expect(fact(t, 'name')).toMatchObject({ value: 'San Bong Lotus', supportingSources: 2 })
    expect(fact(t, 'location')!.value).toEqual(pin)
    expect(verdict(t, 'name')!.value).toBe('San Bong Lotus')
  })

  test('being listed again every month is no sign of life at a venue others stopped seeing', () => {
    const t = truth([
      obs('directory_site', 'name', 'San Lotus', { observedAt: daysAgo(500) }),
      obs('overture', 'name', 'San Lotus', { observedAt: NOW }),
    ])
    expect(t.lastActivityAt).toEqual(daysAgo(500))
    expect(truth([obs('overture', 'name', 'San Lotus')]).lastActivityAt).toEqual(daysAgo(10))
  })

  test('an owner is never overruled', () => {
    const t = truth([
      obs('owner', 'phone', PHONE_A, { sourceRef: 'claim-1', observedAt: daysAgo(900) }),
      obs('overture', 'phone', PHONE_B, { observedAt: NOW }),
    ])
    expect(fact(t, 'phone')!.value).toBe(PHONE_A)
  })

  test('the rule is configuration: without it Overture is a rival like any other', () => {
    const list = [
      obs('directory_site', 'phone', PHONE_A, { observedAt: daysAgo(700) }),
      obs('overture', 'phone', PHONE_B, { observedAt: NOW }),
    ]
    const cfg = { ...DEFAULT_VENUE_TRUTH_CONFIG, fillOnlySources: [] }
    const t = computeVenueTruth(list, STATE, NOW, cfg)
    expect(t.facts.find((f) => f.field === 'phone')!.value).toBe(PHONE_B)
  })
})

describe('on probation', () => {
  test('a venue only it knows is not published; on a known venue it adds nothing yet', () => {
    const alone = truth([obs('overture', 'name', 'San Lotus')], ['overture'])
    expect(alone.publishable).toBe(false)
    expect(alone.verdicts).toEqual([])
    const known = truth(
      [obs('osm', 'name', 'San Lotus'), obs('overture', 'phone', PHONE_A)],
      ['overture'],
    )
    expect(known.publishable).toBe(true)
    expect(fact(known, 'phone')).toBeUndefined()
  })
})
