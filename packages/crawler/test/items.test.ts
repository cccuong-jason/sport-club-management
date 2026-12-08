import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { diffItems, memoryItemLedger, type ItemStatus, type ReconcileInput } from '../src/items'

const V1 = '2026-12-01T00:00:00Z'
const V2 = '2026-12-08T00:00:00Z'
const V3 = '2026-12-15T00:00:00Z'

const input = (over: Partial<ReconcileInput>): ReconcileInput => ({
  sourceId: 'osm_extract',
  areaId: 'ha-noi',
  version: V1,
  runId: 'run-1',
  now: new Date('2026-12-09T00:00:00Z'),
  refs: [],
  commit: true,
  ...over,
})

describe('diffItems', () => {
  test('first seen, seen again, not seen and unchanged, sorted', () => {
    const previous = new Map<string, ItemStatus>([
      ['way/2', 'present'],
      ['way/1', 'present'],
      ['way/9', 'not_seen'],
      ['way/8', 'not_seen'],
      ['way/5', 'present'],
    ])
    expect(diffItems(previous, ['way/5', 'way/9', 'way/7', 'way/3', 'way/3'])).toEqual({
      firstSeen: ['way/3', 'way/7'],
      seenAgain: ['way/9'],
      notSeen: ['way/1', 'way/2'],
      unchanged: 1,
    })
  })
  test('nothing before: everything is new', () => {
    expect(diffItems(new Map(), ['b', 'a'])).toEqual({
      firstSeen: ['a', 'b'],
      seenAgain: [],
      notSeen: [],
      unchanged: 0,
    })
  })

  const refArb = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h')
  test('property: a partition of previous and current refs', () => {
    fc.assert(
      fc.property(
        fc.dictionary(refArb, fc.constantFrom<ItemStatus>('present', 'not_seen')),
        fc.array(refArb),
        (prevObj, refs) => {
          const previous = new Map<string, ItemStatus>(Object.entries(prevObj))
          const d = diffItems(previous, refs)
          const now = new Set<string>(refs)
          const all = [...d.firstSeen, ...d.seenAgain, ...d.notSeen]
          expect(new Set(all).size).toBe(all.length)
          for (const list of [d.firstSeen, d.seenAgain, d.notSeen]) {
            expect(list).toEqual([...list].sort())
          }
          expect(d.firstSeen.length + d.seenAgain.length + d.unchanged).toBe(now.size)
          for (const r of d.firstSeen) expect(previous.has(r)).toBe(false)
          for (const r of d.seenAgain) expect(previous.get(r)).toBe('not_seen')
          for (const r of d.notSeen) {
            expect(previous.get(r)).toBe('present')
            expect(now.has(r)).toBe(false)
          }
          const presentBefore = [...previous].filter(([, s]) => s === 'present').length
          expect(d.notSeen.length + d.unchanged).toBe(presentBefore)
        },
      ),
    )
  })
})

describe('memoryItemLedger', () => {
  test('a first run records every item as first seen', async () => {
    const l = memoryItemLedger()
    const d = await l.reconcile(input({ refs: ['way/1', 'way/2'] }))
    expect(d).toEqual({
      firstSeen: ['way/1', 'way/2'],
      seenAgain: [],
      notSeen: [],
      unchanged: 0,
      stale: false,
    })
    expect(l.events.map((e) => [e.ref, e.event, e.version, e.runId])).toEqual([
      ['way/1', 'first_seen', V1, 'run-1'],
      ['way/2', 'first_seen', V1, 'run-1'],
    ])
    expect([...l.items.values()].every((i) => i.status === 'present')).toBe(true)
  })

  test('vanished items become not_seen, never deleted; a return is seen_again', async () => {
    const l = memoryItemLedger()
    await l.reconcile(input({ refs: ['way/1', 'way/2'] }))
    const now2 = new Date('2026-12-10T00:00:00Z')
    const d2 = await l.reconcile(input({ refs: ['way/2'], version: V2, runId: 'run-2', now: now2 }))
    expect(d2).toMatchObject({ notSeen: ['way/1'], unchanged: 1, firstSeen: [], seenAgain: [] })
    expect(l.items.size).toBe(2)
    const gone = [...l.items.entries()].find(([k]) => k.endsWith('way/1'))![1]
    expect(gone).toMatchObject({
      status: 'not_seen',
      version: V2,
      notSeenSince: now2.toISOString(),
      lastRunId: 'run-2',
      firstSeenAt: '2026-12-09T00:00:00.000Z',
      lastSeenAt: '2026-12-09T00:00:00.000Z',
    })
    // Missing again: no second not_seen event.
    const d3 = await l.reconcile(input({ refs: ['way/2'], version: V2, runId: 'run-3' }))
    expect(d3).toMatchObject({ notSeen: [], unchanged: 1 })
    const d4 = await l.reconcile(input({ refs: ['way/1', 'way/2'], version: V3, runId: 'run-4' }))
    expect(d4).toMatchObject({ seenAgain: ['way/1'], unchanged: 1 })
    const back = [...l.items.entries()].find(([k]) => k.endsWith('way/1'))![1]
    expect(back).toMatchObject({
      status: 'present',
      notSeenSince: null,
      firstSeenAt: gone.firstSeenAt,
    })
    expect(l.events.map((e) => `${e.ref}:${e.event}`)).toEqual([
      'way/1:first_seen',
      'way/2:first_seen',
      'way/1:not_seen',
      'way/1:seen_again',
    ])
  })

  test('a dry run computes the diff and writes nothing', async () => {
    const l = memoryItemLedger()
    const d = await l.reconcile(input({ refs: ['way/1'], commit: false }))
    expect(d.firstSeen).toEqual(['way/1'])
    expect(l.items.size).toBe(0)
    expect(l.events).toEqual([])
  })

  test('an older version than the last one is stale and changes nothing', async () => {
    const l = memoryItemLedger()
    await l.reconcile(input({ refs: ['way/1'], version: V2 }))
    const d = await l.reconcile(input({ refs: ['way/9'], version: V1 }))
    expect(d).toEqual({ firstSeen: [], seenAgain: [], notSeen: [], unchanged: 0, stale: true })
    expect(l.items.size).toBe(1)
    // The same version again is fine (a rerun).
    expect((await l.reconcile(input({ refs: ['way/1'], version: V2 }))).stale).toBe(false)
  })

  test('sources and areas are kept apart', async () => {
    const l = memoryItemLedger()
    await l.reconcile(input({ refs: ['way/1'] }))
    const other = await l.reconcile(input({ areaId: 'da-nang', refs: ['way/2'] }))
    expect(other).toMatchObject({ firstSeen: ['way/2'], notSeen: [] })
    const src = await l.reconcile(input({ sourceId: 'other', refs: [] }))
    expect(src).toMatchObject({ notSeen: [], firstSeen: [] })
    const again = await l.reconcile(input({ refs: ['way/1'] }))
    expect(again).toMatchObject({ unchanged: 1, notSeen: [] })
  })
})
