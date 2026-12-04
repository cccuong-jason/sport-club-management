import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import enJson from '../../config/inquiry-agent-messages.en.json'
import viJson from '../../config/inquiry-agent-messages.vi.json'
import {
  AGENT_CATALOG,
  AGENT_FRAGMENT_KEYS,
  AGENT_PARAMS,
  cleanVenueName,
  fnv1a,
  parseAgentCatalog,
  renderAgentMessage,
  type AgentCatalog,
  type AgentFragmentKey,
} from '../../src/inquiry-agent/domain'

const webVi = JSON.parse(
  readFileSync(new URL('../../../../apps/web/src/messages/vi.json', import.meta.url), 'utf8'),
) as { Brand: { name: string } }

const vi = parseAgentCatalog(viJson)
const en = parseAgentCatalog(enJson)

/** A minimal valid catalog: one variant per key, with both placeholders in the greeting. */
const minimal = (): Record<string, unknown> => ({
  version: 3,
  locale: 'en',
  brand: 'Brand',
  fragments: Object.fromEntries(
    AGENT_FRAGMENT_KEYS.map((k) => [
      k,
      [k === 'greeting.first' ? 'Hi from {brand} to {venueName}' : `text ${k}`],
    ]),
  ),
})

describe('catalog files', () => {
  test('vi and en have the same keys, variant counts and placeholders', () => {
    expect(Object.keys(viJson.fragments).sort()).toEqual([...AGENT_FRAGMENT_KEYS].sort())
    expect(Object.keys(enJson.fragments).sort()).toEqual([...AGENT_FRAGMENT_KEYS].sort())
    for (const key of AGENT_FRAGMENT_KEYS) {
      expect(vi.fragments[key].length, key).toBe(en.fragments[key].length)
      vi.fragments[key].forEach((text, i) => {
        const params = (s: string) => [...s.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1]).sort()
        expect(params(text), `${key}#${i}`).toEqual(params(en.fragments[key][i]!))
        for (const p of params(text)) expect(AGENT_PARAMS).toContain(p)
      })
    }
    expect(vi.version).toBe(en.version)
    expect(vi.locale).toBe('vi')
    expect(en.locale).toBe('en')
  })

  test('the brand is the web Brand.name; the English twin carries none', () => {
    expect(vi.brand).toBe(webVi.Brand.name)
    expect(AGENT_CATALOG.brand).toBe(webVi.Brand.name)
    expect(en.brand).toBeNull()
  })

  test('the English twin is plain ASCII (no Vietnamese)', () => {
    const raw = readFileSync(
      new URL('../../config/inquiry-agent-messages.en.json', import.meta.url),
      'utf8',
    )
    expect([...raw].filter((c) => c.codePointAt(0)! > 0x7e && c !== '\n')).toEqual([])
  })

  test('the Vietnamese catalog is the one the agent sends from', () => {
    expect(AGENT_CATALOG).toEqual(vi)
  })

  test('no fragment states a price, a number or a link', () => {
    for (const c of [vi, en]) {
      for (const key of AGENT_FRAGMENT_KEYS) {
        for (const text of c.fragments[key]) {
          if (key.startsWith('ask.pitch_types')) continue // pitch sizes are part of the question
          expect(text, key).not.toMatch(/[0-9]/)
          expect(text, key).not.toMatch(/https?:|www\./)
        }
      }
    }
  })
})

describe('parseAgentCatalog', () => {
  test('a minimal catalog parses, brand optional', () => {
    const c = parseAgentCatalog(minimal())
    expect(c.version).toBe(3)
    expect(c.brand).toBe('Brand')
    const { brand: _b, ...rest } = minimal()
    expect(parseAgentCatalog(rest).brand).toBeNull()
  })

  const refusals: [string, (o: Record<string, unknown>) => unknown, RegExp][] = [
    ['null input', () => null, /version must be >= 1/],
    ['version 0', (o) => ({ ...o, version: 0 }), /version must be >= 1/],
    ['fractional version', (o) => ({ ...o, version: 1.5 }), /version must be >= 1/],
    ['missing locale', (o) => ({ ...o, locale: undefined }), /locale is required/],
    ['empty locale', (o) => ({ ...o, locale: '' }), /locale is required/],
    ['non-string brand', (o) => ({ ...o, brand: 7 }), /brand must be a non-empty string/],
    ['blank brand', (o) => ({ ...o, brand: '  ' }), /brand must be a non-empty string/],
    [
      'unknown fragment',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ask.weather': ['x'] } }),
      /unknown fragments: ask.weather/,
    ],
    [
      'no fragments',
      (o) => ({ ...o, fragments: undefined }),
      /greeting.first needs at least one variant/,
    ],
    [
      'missing key',
      (o) => {
        const f = { ...(o.fragments as Record<string, unknown>) }
        delete f['opt_out.ack']
        return { ...o, fragments: f }
      },
      /opt_out.ack needs at least one variant/,
    ],
    [
      'empty variants',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ack.thanks': [] } }),
      /ack.thanks needs at least one variant/,
    ],
    [
      'non-array variants',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ack.thanks': 'x' } }),
      /ack.thanks needs at least one variant/,
    ],
    [
      'non-string variant',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ack.thanks': [3] } }),
      /ack.thanks has an empty or overlong variant/,
    ],
    [
      'blank variant',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ack.thanks': [' '] } }),
      /ack.thanks has an empty or overlong variant/,
    ],
    [
      'overlong variant',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ack.thanks': ['x'.repeat(601)] } }),
      /ack.thanks has an empty or overlong variant/,
    ],
    [
      'unknown placeholder',
      (o) => ({ ...o, fragments: { ...(o.fragments as object), 'ask.prices': ['{price} ok?'] } }),
      /ask.prices uses unknown placeholder \{price\}/,
    ],
  ]
  for (const [name, patch, error] of refusals) {
    test(`refuses: ${name}`, () => {
      expect(() => parseAgentCatalog(patch(minimal()))).toThrowError(error)
    })
  }

  test('a 600-character variant is allowed', () => {
    const o = minimal()
    o.fragments = { ...(o.fragments as object), 'ack.thanks': ['x'.repeat(600)] }
    expect(parseAgentCatalog(o).fragments['ack.thanks'][0]).toHaveLength(600)
  })
})

describe('cleanVenueName', () => {
  test.each([
    ['  Pitch   A  ', 'Pitch A'],
    ['Pitch\nA\tB', 'Pitch A B'],
    [`Pitch${String.fromCodePoint(0)}A${String.fromCodePoint(127)}B`, 'Pitch A B'],
    ['', ''],
    ['x'.repeat(200), 'x'.repeat(120)],
  ])('%j -> %j', (input, out) => expect(cleanVenueName(input)).toBe(out))

  test('keeps Vietnamese letters', () => {
    const name = `S${String.fromCodePoint(0xe2)}n ${String.fromCodePoint(0x110)}${String.fromCodePoint(0x1ea1)}i`
    expect(cleanVenueName(` ${name} `)).toBe(name)
  })
})

describe('renderAgentMessage', () => {
  const ctx = { conversationId: 'conv-1', turn: 0, venueName: 'Pitch A' }

  test('renders the fragments one per line with the brand and venue name', () => {
    const r = renderAgentMessage({ fragments: ['greeting.first', 'ask.operating'] }, ctx)
    expect(r.catalogVersion).toBe(AGENT_CATALOG.version)
    expect(r.fragments).toHaveLength(2)
    expect(r.fragments[0]).toMatch(/^greeting\.first#[01]$/)
    expect(r.fragments[1]).toMatch(/^ask\.operating#[01]$/)
    const lines = r.text.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain(AGENT_CATALOG.brand!)
    expect(lines[0]).toContain('Pitch A')
    expect(r.text).not.toMatch(/\{[a-zA-Z]+\}/)
  })

  test('variant = hash(conversation, key, turn) modulo the variant count', () => {
    const r = renderAgentMessage({ fragments: ['ack.thanks'] }, { ...ctx, turn: 5 })
    const i = fnv1a('conv-1:ack.thanks:5') % AGENT_CATALOG.fragments['ack.thanks'].length
    expect(r.fragments).toEqual([`ack.thanks#${i}`])
    expect(r.text).toBe(AGENT_CATALOG.fragments['ack.thanks'][i])
  })

  test('deterministic: the same inputs give the same text', () => {
    const plan = { fragments: ['ack.thanks', 'ask.prices'] as AgentFragmentKey[] }
    expect(renderAgentMessage(plan, ctx)).toEqual(renderAgentMessage(plan, ctx))
  })

  test('wordings vary across conversations', () => {
    const seen = new Set<string>()
    for (let n = 0; n < 40; n++) {
      seen.add(
        renderAgentMessage({ fragments: ['ack.thanks'] }, { ...ctx, conversationId: `c${n}` }).text,
      )
    }
    expect(seen.size).toBe(AGENT_CATALOG.fragments['ack.thanks'].length)
  })

  test('the venue name is cleaned before it is inserted', () => {
    const r = renderAgentMessage(
      { fragments: ['greeting.first'] },
      { ...ctx, venueName: ' Pitch\n\nA ' },
    )
    expect(r.text).toContain('Pitch A')
    expect(r.text).not.toContain('\n')
  })

  test('an explicit brand overrides the catalog brand; a catalog without one needs it', () => {
    const r = renderAgentMessage({ fragments: ['greeting.first'] }, { ...ctx, brand: 'Other' }, en)
    expect(r.text).toContain('Other')
    expect(() => renderAgentMessage({ fragments: ['greeting.first'] }, ctx, en)).toThrowError(
      /no brand name/,
    )
  })

  test('an empty plan is refused', () => {
    expect(() => renderAgentMessage({ fragments: [] }, ctx)).toThrowError(/at least one fragment/)
  })

  test('a custom catalog', () => {
    const c: AgentCatalog = parseAgentCatalog(minimal())
    expect(renderAgentMessage({ fragments: ['greeting.first'] }, ctx, c)).toEqual({
      text: 'Hi from Brand to Pitch A',
      fragments: ['greeting.first#0'],
      catalogVersion: 3,
    })
  })

  test('property: every plan renders to known fragments without placeholders', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...AGENT_FRAGMENT_KEYS), { minLength: 1, maxLength: 4 }),
        fc.string(),
        fc.nat(50),
        fc.string().filter((s) => !s.includes('{')),
        (keys, conversationId, turn, venueName) => {
          const r = renderAgentMessage({ fragments: keys }, { conversationId, turn, venueName })
          expect(r.fragments).toHaveLength(keys.length)
          r.fragments.forEach((f, i) => {
            const [key, n] = f.split('#')
            expect(key).toBe(keys[i])
            expect(Number(n)).toBeLessThan(AGENT_CATALOG.fragments[keys[i]!].length)
          })
          expect(r.text).not.toMatch(/\{(brand|venueName)\}/)
        },
      ),
    )
  })
})
