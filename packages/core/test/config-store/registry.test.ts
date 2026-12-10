import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  CONFIG_MODULES,
  CONFIG_MODULE_IDS,
  CONFIG_REGISTRY,
  type ConfigRegistryError,
  createConfigReader,
  createConfigRegistry,
  deepEqual,
  deepMerge,
  defaultsConfigReader,
  effectiveDocument,
  planPublish,
  runtimeValue,
  toConfigIssues,
  validateDocument,
  type ConfigModuleDefinition,
  type JsonObject,
} from '../../src/config-store'

/* The config registry, validation into field issues, publish plans, rollback and the reader. */

const Toy = z.strictObject({
  limit: z.int().min(1).max(100),
  ratio: z.number().min(0).max(1),
  mode: z.enum(['fast', 'slow']),
  hosts: z.record(z.string().regex(/^[a-z.]+$/), z.int().min(100)),
  nested: z.strictObject({ on: z.boolean(), tags: z.array(z.string()).max(3) }),
})
type Toy = z.infer<typeof Toy>
const toy: ConfigModuleDefinition<Toy> = {
  id: 'toy',
  schema: Toy,
  defaults: { limit: 10, ratio: 0.5, mode: 'fast', hosts: {}, nested: { on: true, tags: [] } },
  liveConsumers: [],
}

const toyDoc: fc.Arbitrary<Toy> = fc.record({
  limit: fc.integer({ min: 1, max: 100 }),
  ratio: fc.double({ min: 0, max: 1, noNaN: true }),
  mode: fc.constantFrom('fast' as const, 'slow' as const),
  hosts: fc.dictionary(
    fc.constantFrom('a.vn', 'b.vn', 'c.vn'),
    fc.integer({ min: 100, max: 10_000 }),
    { maxKeys: 3 },
  ),
  nested: fc.record({
    on: fc.boolean(),
    tags: fc.array(fc.string({ maxLength: 4 }), { maxLength: 3 }),
  }),
})

describe('registry', () => {
  test('every registered module: defaults pass, ids sorted and unique', () => {
    expect(CONFIG_REGISTRY.modules.map((m) => m.id)).toEqual(CONFIG_MODULE_IDS)
    for (const id of CONFIG_MODULE_IDS) {
      const def = CONFIG_REGISTRY.get(id)!
      expect(validateDocument(def, def.defaults).ok, id).toBe(true)
      expect(effectiveDocument(def, {}), id).toEqual({ ok: true, value: expect.anything() })
    }
  })

  test('bad ids, duplicates and invalid defaults are refused at start', () => {
    const err = (defs: ConfigModuleDefinition[]) => {
      try {
        createConfigRegistry(defs)
        return null
      } catch (e) {
        return (e as ConfigRegistryError).code
      }
    }
    expect(err([{ ...toy, id: 'Bad-Id' } as ConfigModuleDefinition])).toBe('invalid_module_id')
    expect(err([toy as ConfigModuleDefinition, toy as ConfigModuleDefinition])).toBe(
      'duplicate_module',
    )
    expect(
      err([{ ...toy, defaults: { ...toy.defaults, limit: 0 } } as ConfigModuleDefinition]),
    ).toBe('invalid_defaults')
    // Defaults the schema would change (a default filled in) are not the stored form.
    const filling = { ...toy, schema: Toy.extend({ extra: z.int().default(1) }) }
    expect(err([filling as unknown as ConfigModuleDefinition])).toBe('invalid_defaults')
    expect(
      err([{ ...toy, defaults: { ...toy.defaults, ratio: Number.NaN } } as ConfigModuleDefinition]),
    ).toBe('invalid_defaults')
    expect(createConfigRegistry([toy as ConfigModuleDefinition]).get('nope')).toBeUndefined()
  })
})

describe('validation issues', () => {
  test('codes and params, never English text; sorted by path', () => {
    const v = validateDocument(toy, {
      limit: 0,
      ratio: 2,
      mode: 'medium',
      hosts: { 'B!': 50 },
      nested: { on: 'yes', tags: ['a', 'b', 'c', 'd'] },
      extra: 1,
    })
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.issues).toEqual([
      { path: '', code: 'unrecognized_keys', params: { keys: 'extra' } },
      { path: 'hosts', code: 'unrecognized_keys', params: { keys: 'B!' } },
      { path: 'limit', code: 'too_small', params: { minimum: 1, inclusive: 1 } },
      { path: 'mode', code: 'invalid_value', params: { values: 'fast, slow' } },
      { path: 'nested.on', code: 'invalid_type', params: { expected: 'boolean' } },
      { path: 'nested.tags', code: 'too_big', params: { maximum: 3, inclusive: 1 } },
      { path: 'ratio', code: 'too_big', params: { maximum: 1, inclusive: 1 } },
    ])
  })

  test('non-JSON and non-object documents', () => {
    expect(validateDocument(toy, { ...toy.defaults, ratio: Infinity })).toEqual({
      ok: false,
      issues: [{ path: 'ratio', code: 'not_json', params: { reason: 'not_finite' } }],
    })
    expect(validateDocument(toy, [1])).toEqual({
      ok: false,
      issues: [{ path: '', code: 'invalid_type', params: { expected: 'object' } }],
    })
  })

  test('custom rules carry their rule name; formats and multiples', () => {
    const S = z.strictObject({
      a: z.number().refine((n) => n !== 3, { params: { rule: 'not_three' } }),
      b: z.number().refine((n) => n !== 4),
      c: z.email(),
      d: z.number().multipleOf(5),
      e: z.number().gt(1),
    })
    const r = S.safeParse({ a: 3, b: 4, c: 'x', d: 7, e: 1 })
    expect(toConfigIssues(r.error!)).toEqual([
      { path: 'a', code: 'custom', params: { rule: 'not_three' } },
      { path: 'b', code: 'custom', params: { rule: 'custom' } },
      { path: 'c', code: 'invalid_format', params: { format: 'email' } },
      { path: 'd', code: 'not_multiple_of', params: { divisor: 5 } },
      { path: 'e', code: 'too_small', params: { minimum: 1, inclusive: 0 } },
    ])
  })
})

describe('publish plans and rollback', () => {
  test('a plan stores the minimal override and lists the changes', () => {
    const doc = { ...toy.defaults, limit: 20, hosts: { 'a.vn': 500 } }
    expect(planPublish(toy, toy.defaults, doc)).toEqual({
      ok: true,
      overrides: { hosts: { 'a.vn': 500 }, limit: 20 },
      effective: { ...doc, nested: { on: true, tags: [] } },
      // An empty object is a leaf: it goes away when the first host arrives.
      changes: [
        { path: 'hosts', before: {} },
        { path: 'hosts.a.vn', after: 500 },
        { path: 'limit', before: 10, after: 20 },
      ],
    })
    expect(planPublish(toy, toy.defaults, { ...doc, limit: -1 }).ok).toBe(false)
  })

  test('effective is deterministic: the same overrides always give the same value', () => {
    fc.assert(
      fc.property(toyDoc, (doc) => {
        const plan = planPublish(toy, toy.defaults, doc)
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        const a = effectiveDocument(toy, plan.overrides)
        const b = effectiveDocument(toy, JSON.parse(JSON.stringify(plan.overrides)) as JsonObject)
        expect(a).toEqual(b)
        expect(a.ok && deepEqual(a.value, doc)).toBe(true)
      }),
      { numRuns: 300 },
    )
  })

  test('rollback restores exactly: re-storing an old version gives its effective value back', () => {
    // A history of publishes, as overrides; rolling back to k stores version k's overrides.
    fc.assert(
      fc.property(fc.array(toyDoc, { minLength: 1, maxLength: 6 }), fc.nat(), (docs, pick) => {
        const versions: JsonObject[] = [{}]
        let current = toy.defaults
        for (const d of docs) {
          const plan = planPublish(toy, current, d)
          if (!plan.ok) throw new Error('valid by construction')
          versions.push(plan.overrides)
          current = plan.effective
        }
        const k = pick % versions.length
        const restored = effectiveDocument(toy, structuredClone(versions[k]!))
        const original =
          k === 0 ? { ok: true, value: toy.defaults } : effectiveDocument(toy, versions[k]!)
        expect(restored).toEqual(original)
        if (k > 0) expect(restored.ok && deepEqual(restored.value, docs[k - 1])).toBe(true)
      }),
      { numRuns: 200 },
    )
  })
})

describe('registered module rules', () => {
  test('discovery weights must sum to one', () => {
    const def = CONFIG_MODULES.discovery
    const doc = structuredClone(def.defaults)
    doc.venue.weights.trust += 0.1
    const v = validateDocument(def, doc)
    expect(v.ok ? [] : v.issues).toEqual([
      { path: 'venue.weights', code: 'custom', params: { rule: 'weights_sum_to_one' } },
    ])
  })

  test('entity resolution: steps ascend and end open; auto-merge above review; Infinity round trip', () => {
    const def = CONFIG_MODULES.entity_resolution
    const unordered = structuredClone(def.defaults)
    unordered.distance = [
      { maxM: 100, logOdds: 1 },
      { maxM: 50, logOdds: 0 },
      { maxM: null, logOdds: -1 },
    ]
    const closed = structuredClone(def.defaults)
    closed.coarseDistance = [{ maxM: 100, logOdds: 1 }]
    const bands = structuredClone(def.defaults)
    bands.bands.autoMerge = bands.bands.review - 1
    const issues = (d: unknown) => {
      const v = validateDocument(def, d)
      return v.ok ? [] : v.issues.map((i) => i.params.rule ?? i.code)
    }
    expect(issues(unordered)).toEqual(['steps_ascending_open_ended'])
    expect(issues(closed)).toEqual(['steps_ascending_open_ended'])
    expect(issues(bands)).toEqual(['auto_merge_above_review'])
    const runtime = runtimeValue(def, def.defaults)
    expect(runtime.distance.at(-1)!.maxM).toBe(Number.POSITIVE_INFINITY)
  })

  test('politeness: hosts and source ids are checked, intervals bounded', () => {
    const def = CONFIG_MODULES.crawl_politeness
    expect(
      validateDocument(def, {
        hostIntervalsMs: { 'toplist.vn': 5000 },
        sources: { toplist: { recrawlDays: 7 } },
      }).ok,
    ).toBe(true)
    const v = validateDocument(def, {
      hostIntervalsMs: { 'Not A Host': 5 },
      sources: { 'X-1': {} },
    })
    expect(v.ok).toBe(false)
  })

  test('scheduler crons are five fields per known job', () => {
    const def = CONFIG_MODULES.scheduler
    expect(
      validateDocument(def, { crons: { ...def.defaults.crons, retention: '0 3 * *' } }).ok,
    ).toBe(false)
    expect(validateDocument(def, { crons: { ...def.defaults.crons, nope: '* * * * *' } }).ok).toBe(
      false,
    )
  })

  test('keys a lenient schema would drop are refused, nested ones included', () => {
    const def = CONFIG_REGISTRY.get('phone_verification')!
    const v = effectiveDocument(def, {
      codeTtlMinute: 5,
      limits: { perNumber: { limit: 3, windowsMs: 1 } },
    })
    expect(v.ok).toBe(false)
    expect(v.ok ? [] : v.issues).toEqual([
      { path: '', code: 'unrecognized_keys', params: { keys: 'codeTtlMinute' } },
      { path: 'limits.perNumber', code: 'unrecognized_keys', params: { keys: 'windowsMs' } },
    ])
    expect(effectiveDocument(def, { limits: { perNumber: { limit: 3 } } }).ok).toBe(true)
  })

  test('merging overrides into registered defaults keeps unknown keys out', () => {
    for (const id of CONFIG_MODULE_IDS) {
      const def = CONFIG_REGISTRY.get(id)!
      const v = effectiveDocument(def, { zz_unknown: 1 })
      expect(v.ok, id).toBe(false)
      expect(deepMerge(def.defaults, {}), id).toEqual(def.defaults)
    }
  })
})

describe('reader', () => {
  const load =
    (rows: Record<string, { version: number; overrides: JsonObject } | null | Error>) =>
    async (id: string) => {
      const r = rows[id] ?? null
      if (r instanceof Error) throw r
      return r
    }

  test('defaults without a store; cached for the TTL; single flight', async () => {
    let calls = 0
    let clock = 0
    const reader = createConfigReader(null, {
      ttlMs: 100,
      now: () => clock,
      load: async (id) => {
        calls++
        await new Promise((r) => setTimeout(r, 1))
        return id === 'discovery' ? { version: 2, overrides: { minFactConfidence: 0.3 } } : null
      },
    })
    const [a, b] = await Promise.all([reader.read('discovery'), reader.read('discovery')])
    expect(a).toBe(b)
    expect(a).toMatchObject({ version: 2, source: 'store', problem: null })
    expect(calls).toBe(1)
    clock = 99
    await reader.read('discovery')
    expect(calls).toBe(1)
    clock = 100
    await reader.read('discovery')
    expect(calls).toBe(2)
    reader.invalidate('discovery')
    await reader.read('discovery')
    expect(calls).toBe(3)
    reader.invalidate()
    await reader.read('discovery')
    expect(calls).toBe(4)
    expect((await reader.read('player_card')).source).toBe('defaults')
  })

  test('a failing store keeps the last good value as stale, else the defaults; problems reported once', async () => {
    const rows: Record<string, { version: number; overrides: JsonObject } | Error | null> = {
      discovery: { version: 1, overrides: { minFactConfidence: 0.3 } },
    }
    const problems: string[] = []
    let clock = 0
    const reader = createConfigReader(null, {
      ttlMs: 10,
      now: () => clock,
      load: load(rows),
      onProblem: (id, p) => problems.push(`${id}:${p}`),
    })
    expect((await reader.get('discovery')).minFactConfidence).toBe(0.3)
    rows.discovery = new Error('down')
    clock = 10
    expect(await reader.read('discovery')).toMatchObject({
      source: 'stale',
      problem: 'config_unavailable',
      version: 1,
    })
    clock = 20
    await reader.read('discovery')
    expect(problems).toEqual(['discovery:config_unavailable'])
    rows.venue_truth = new Error('down')
    expect(await reader.read('venue_truth')).toMatchObject({
      source: 'defaults',
      problem: 'config_unavailable',
    })
    rows.discovery = { version: 3, overrides: {} }
    clock = 30
    expect(await reader.read('discovery')).toMatchObject({
      source: 'store',
      problem: null,
      version: 3,
    })
    await expect(reader.read('nope' as never)).rejects.toThrow('unknown config module')
  })

  test('defaultsConfigReader serves the code defaults', async () => {
    const r = defaultsConfigReader()
    expect(await r.get('venue_closure')).toEqual(CONFIG_MODULES.venue_closure.defaults)
  })
})

describe('module helpers', () => {
  test('host spacing: exact host, its www twin, or the fallback', async () => {
    const {
      politeHostInterval,
      venueTruthConfigOf,
      DEFAULT_VENUE_TRUTH_TUNABLES,
      DEFAULT_CLOSURE_CONFIG,
    } = await import('../../src/config-store')
    const p = { hostIntervalsMs: { 'toplist.vn': 5000, 'www.b.vn': 700 }, sources: {} }
    expect(politeHostInterval(p, 'toplist.vn', 1)).toBe(5000)
    expect(politeHostInterval(p, 'WWW.toplist.vn', 1)).toBe(5000)
    expect(politeHostInterval(p, 'b.vn', 1)).toBe(700)
    expect(politeHostInterval(p, 'c.vn', 1)).toBe(1)
    expect(
      venueTruthConfigOf(DEFAULT_VENUE_TRUTH_TUNABLES, DEFAULT_CLOSURE_CONFIG).closure,
    ).toEqual(DEFAULT_CLOSURE_CONFIG)
  })

  test('issues for the same path and code are reported once', () => {
    const S = z.strictObject({ a: z.string().min(3).regex(/^x/).regex(/y$/) })
    const r = S.safeParse({ a: 'b' })
    expect(toConfigIssues(r.error!).map((i) => `${i.path}:${i.code}`)).toEqual([
      'a:invalid_format',
      'a:too_small',
    ])
  })
})

describe('issue mapping edge cases', () => {
  test('null overrides are the defaults; synthetic issues map defensively', () => {
    expect(effectiveDocument(toy, null)).toEqual({ ok: true, value: toy.defaults })
    const fake = new z.ZodError([
      { code: 'invalid_value', path: ['m'], values: 'x', message: '' } as never,
      { code: 'unrecognized_keys', path: [], keys: 'x', message: '' } as never,
      { code: 'custom', path: ['c'], params: { rule: 7 }, message: '' } as never,
      { code: 'invalid_type', path: ['t'], expected: { k: 1 }, message: '' } as never,
      { code: 'too_small', path: ['s'], minimum: 1, inclusive: false, message: '' } as never,
      { code: 'too_big', path: ['b'], maximum: 9, inclusive: false, message: '' } as never,
      { code: 'invalid_union', path: ['u'], errors: [], message: '' } as never,
    ])
    expect(toConfigIssues(fake)).toEqual([
      { path: '', code: 'unrecognized_keys', params: { keys: '' } },
      { path: 'b', code: 'too_big', params: { maximum: 9, inclusive: 0 } },
      { path: 'c', code: 'custom', params: { rule: 7 } },
      { path: 'm', code: 'invalid_value', params: { values: '' } },
      { path: 's', code: 'too_small', params: { minimum: 1, inclusive: 0 } },
      { path: 't', code: 'invalid_type', params: { expected: '[object Object]' } },
      { path: 'u', code: 'custom', params: { rule: 'custom' } },
    ])
  })
})
