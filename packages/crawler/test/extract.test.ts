import { describe, expect, test } from 'vitest'
import { anthropicExtractor, modelTag } from '../src/extract/anthropic'
import { rulesExtractor } from '../src/extract/rules'
import { pageToCandidates, postDateIso } from '../src/extract/to-candidates'
import type { ExtractedPage, ExtractInput } from '../src/extract/types'
import { CrawlError } from '../src/errors'
import { htmlToText, pageTitle, detectPublishedAt } from '../src/html'
import type { RawDocument } from '../src/sources/types'
import { fold } from '../src/text'
import { fakeFetch, fixture, fixtureJson, json, now, stored } from './helpers'

const KEY = 'sk-test-not-a-real-key'
const recorded = () => fixtureJson<Record<string, unknown>>('anthropic-extract-response.json')

const input: ExtractInput = {
  url: 'https://epsilon.example/',
  text: 'Price list ...',
  title: 'Epsilon',
  images: [
    { key: 'crawl/web-page/a.jpg', mediaType: 'image/jpeg', base64: 'AAAA' },
    { key: 'crawl/web-page/b.svg', mediaType: 'image/svg+xml', base64: 'BBBB' },
  ],
}

const htmlDoc = (name: string, url: string): RawDocument => {
  const body = fixture(name)
  return {
    source: 'web_page',
    sourceRef: url,
    url,
    kind: 'html',
    contentType: 'text/html',
    bytes: new TextEncoder().encode(body),
    httpStatus: 200,
    fetchedAt: now().toISOString(),
    publishedAt: detectPublishedAt(body),
  }
}

const values = (c: { observations: { field: string; value: unknown }[] }, field: string) =>
  c.observations.filter((o) => o.field === field).map((o) => o.value)

describe('anthropic extractor', () => {
  test('ids carry the model and the prompt version', () => {
    expect(modelTag('claude-haiku-5-5')).toBe('haiku-5.5')
    expect(modelTag('claude-opus-5')).toBe('opus-5')
    expect(modelTag('custom')).toBe('custom')
    expect(modelTag('anthropic/claude-opus-5.6')).toBe('opus-5.6')
    expect(modelTag('qwen/qwen3-32b:free')).toBe('qwen_qwen3-32b:free')
    expect(anthropicExtractor({ apiKey: KEY }).id).toBe('llm-haiku-5.5@prompt-v2')
    expect(anthropicExtractor({ apiKey: KEY, model: 'claude-opus-5-6' }).id).toBe(
      'llm-opus-5.6@prompt-v2',
    )
  })

  test('without a key it is disabled with a code and never calls out', async () => {
    const f = fakeFetch(() => json(recorded()))
    const x = anthropicExtractor({ apiKey: undefined, fetch: f })
    expect(x.availability()).toEqual({ enabled: false, code: 'extractor_not_configured' })
    await expect(x.extract(input)).rejects.toMatchObject({ code: 'extractor_not_configured' })
    expect(f.calls).toHaveLength(0)
  })

  test('sends the model, the schema, the images, and parses the recorded answer', async () => {
    const f = fakeFetch(() => json(recorded()))
    const x = anthropicExtractor({ apiKey: KEY, prompt: 'prompt-v1', fetch: f, maxRetries: 0 })
    const res = await x.extract(input)

    expect(f.calls).toHaveLength(1)
    const call = f.calls[0]!
    expect(String(call.url)).toMatch(/\/v1\/messages$/)
    const body = JSON.parse(String(call.init!.body)) as {
      model: string
      max_tokens: number
      system: string
      messages: { content: { type: string; source?: { media_type: string } }[] }[]
      output_config: { format: { type: string; schema: unknown }; effort: string }
    }
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.max_tokens).toBe(4096)
    expect(body.output_config.effort).toBe('low')
    expect(body.output_config.format.type).toBe('json_schema')
    expect(JSON.stringify(body.output_config.format.schema)).toContain('statusNotice')
    const content = body.messages[0]!.content
    // Only supported image types go to the model; the text block comes last.
    expect(content.map((b) => b.type)).toEqual(['image', 'text'])
    expect(content[0]!.source!.media_type).toBe('image/jpeg')
    // The key travels in a header, never in the URL or body.
    expect(String(call.url)).not.toContain(KEY)
    expect(String(call.init!.body)).not.toContain(KEY)

    expect(res.usage).toEqual({ inputTokens: 2300, outputTokens: 640 })
    expect(res.truncated).toBe(false)
    expect(res.page.isVenuePage).toBe(true)
    expect(res.page.venues).toHaveLength(1)
    expect(fold(res.page.venues[0]!.name)).toBe('san bong epsilon')
  })

  test('cuts long pages and says so; the estimate covers text, images and output', async () => {
    const f = fakeFetch(() => json(recorded()))
    const x = anthropicExtractor({
      apiKey: KEY,
      prompt: 'prompt-v1',
      fetch: f,
      maxRetries: 0,
      maxInputChars: 10,
    })
    const long = { ...input, text: 'x'.repeat(50) }
    expect((await x.extract(long)).truncated).toBe(true)
    const body = JSON.parse(String(f.calls[0]!.init!.body)) as {
      messages: { content: { type: string; text?: string }[] }[]
    }
    expect(body.messages[0]!.content.at(-1)!.text).toContain(`<page>\n${'x'.repeat(10)}\n</page>`)

    const est = anthropicExtractor({ apiKey: KEY }).estimateTokens
    expect(est({ ...input, images: [] }) + 1600).toBe(est(input))
    expect(est({ ...input, images: [] })).toBeGreaterThan(4096)
  })

  test.each([
    ['refusal', 'llm_refused'],
    ['max_tokens', 'llm_truncated'],
  ])('stop reason %s fails with %s and still reports usage', async (stop, code) => {
    const f = fakeFetch(() => json({ ...recorded(), stop_reason: stop }))
    const err = await anthropicExtractor({
      apiKey: KEY,
      prompt: 'prompt-v1',
      fetch: f,
      maxRetries: 0,
    })
      .extract(input)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({
      code,
      retryable: false,
      usage: { inputTokens: 2300, outputTokens: 640 },
    })
  })

  test('an answer that does not match the schema is invalid output', async () => {
    const r = recorded()
    const bad = { ...r, content: [{ type: 'text', text: '{"isVenuePage": "yes"}' }] }
    const err = await anthropicExtractor({
      apiKey: KEY,
      fetch: fakeFetch(() => json(bad)),
      maxRetries: 0,
    })
      .extract(input)
      .catch((e: unknown) => e)
    expect((err as CrawlError).code).toBe('llm_invalid_output')
  })

  test.each([
    [429, 'llm_rate_limited', true],
    [401, 'llm_auth', false],
    [403, 'llm_auth', false],
    [400, 'llm_rejected', false],
    [500, 'llm_unavailable', true],
    [529, 'llm_unavailable', true],
    [404, 'llm_error', false],
  ])('HTTP %i maps to %s', async (status, code, retryable) => {
    const f = fakeFetch(() =>
      json({ type: 'error', error: { type: 'some_error', message: 'nope' } }, status),
    )
    const err = await anthropicExtractor({
      apiKey: KEY,
      prompt: 'prompt-v1',
      fetch: f,
      maxRetries: 0,
    })
      .extract(input)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CrawlError)
    expect(err).toMatchObject({ code, retryable })
    expect(String((err as Error).message)).not.toContain(KEY)
  })

  test('a network failure is retryable', async () => {
    const f = fakeFetch(() => Promise.reject(new TypeError('fetch failed')))
    const err = await anthropicExtractor({
      apiKey: KEY,
      prompt: 'prompt-v1',
      fetch: f,
      maxRetries: 0,
    })
      .extract(input)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'llm_unavailable', retryable: true })
  })
})

describe('pageToCandidates', () => {
  const doc = stored(htmlDoc('web-page-prices.html', 'https://epsilon.example/'))
  const page = (): ExtractedPage => {
    const text = (recorded().content as { type: string; text?: string }[]).find(
      (b) => b.type === 'text',
    )!.text!
    return JSON.parse(text) as ExtractedPage
  }

  test('normalizes what the model copied, and records extractor and evidence', () => {
    const r = pageToCandidates(doc, page(), 'llm-haiku-5.5@prompt-v1', '')
    expect(r.candidates).toHaveLength(1)
    const c = r.candidates[0]!
    expect(c.sourceRef).toBe('https://epsilon.example/')
    expect(values(c, 'phone')).toEqual(['+84912345678'])
    expect(values(c, 'zalo')).toEqual(['+84912345678'])
    expect(values(c, 'price')).toEqual([
      {
        pitchType: '7',
        dayType: 'weekday',
        from: '17:00',
        to: '22:00',
        amountVnd: 650_000,
        unit: 'hour',
      },
      {
        pitchType: '5',
        dayType: 'weekend',
        from: '06:00',
        to: '17:00',
        amountVnd: 300_000,
        unit: 'hour',
      },
      // 6tr5 per month is a long-term rental, not an hourly price: dropped.
      {
        pitchType: '7',
        dayType: 'weekend',
        from: '17:00',
        to: '22:00',
        amountVnd: 750_000,
        unit: 'hour',
      },
    ])
    expect(values(c, 'opening_hours')).toEqual([
      [{ days: [0, 1, 2, 3, 4, 5, 6], open: '05:00', close: '23:00' }],
    ])
    expect(values(c, 'pitch_types')).toEqual([['7', '5']])
    expect(values(c, 'pitch_count')).toEqual([3])
    expect(values(c, 'lighting')).toEqual([true])
    expect(values(c, 'surface')).toEqual(['artificial_grass'])
    expect(values(c, 'status')).toEqual([])
    for (const o of c.observations) {
      expect(o.extractor).toBe('llm-haiku-5.5@prompt-v1')
      expect(o.evidenceKey).toBe(doc.meta.key)
      // The post date the page states wins over fetchedAt.
      expect(o.observedAt).toBe('2026-11-14T17:00:00.000Z')
      expect(o.extractorConfidence).toBeGreaterThan(0)
      expect(o.extractorConfidence).toBeLessThanOrEqual(0.9)
    }
  })

  test('several venues on one page get distinct source refs', () => {
    const p = page()
    const v = p.venues[0]!
    p.venues = [v, { ...v, name: 'Other Pitch' }]
    const r = pageToCandidates(doc, p, 'x', '')
    expect(r.candidates.map((c) => c.sourceRef)).toEqual([
      'https://epsilon.example/#san-bong-epsilon',
      'https://epsilon.example/#other-pitch',
    ])
  })

  test('skips pages that are not about venues and venues the model doubts', () => {
    const p = page()
    expect(pageToCandidates(doc, { ...p, isVenuePage: false }, 'x', '').skipped).toEqual([
      'not_a_venue_page',
    ])
    p.venues[0]!.confidence = 0.1
    expect(pageToCandidates(doc, p, 'x', '').skipped).toEqual(['low_confidence'])
  })

  test('postDate must be a plausible past date', () => {
    const at = now().toISOString()
    expect(postDateIso('2026-11-15', at)).toBe('2026-11-14T17:00:00.000Z')
    expect(postDateIso('2027-05-01', at)).toBeNull()
    expect(postDateIso('1999-01-01', at)).toBeNull()
    expect(postDateIso('15/11/2026', at)).toBeNull()
    expect(postDateIso(null, at)).toBeNull()
  })
})

describe('rules extractor and transfer signals', () => {
  test('a transfer post becomes a low-confidence closed status dated by the post', async () => {
    const raw = htmlDoc('web-page-transfer.html', 'https://zeta.example/')
    const body = fixture('web-page-transfer.html')
    const text = htmlToText(body)
    const x = rulesExtractor()
    expect(x.availability()).toEqual({ enabled: true })
    expect(x.estimateTokens({ url: null, text, title: null, images: [] })).toBe(0)
    const res = await x.extract({ url: raw.url, text, title: pageTitle(body), images: [] })
    expect(res.usage).toEqual({ inputTokens: 0, outputTokens: 0 })

    const r = pageToCandidates(stored(raw), res.page, x.id, text)
    expect(r.candidates).toHaveLength(1)
    const c = r.candidates[0]!
    expect(fold(values(c, 'name')[0] as string)).toBe('san zeta')
    expect(values(c, 'phone')).toEqual(['+84987654321'])
    const status = c.observations.find((o) => o.field === 'status')!
    expect(status).toMatchObject({
      value: 'closed',
      extractorConfidence: 0.3,
      observedAt: '2026-10-01T01:00:00.000Z',
      extractor: 'rules-v3',
    })
  })

  test('the name comes from the title before a site suffix; no title, no venue', async () => {
    const x = rulesExtractor()
    const named = await x.extract({
      url: null,
      text: 'San 7 500k/h',
      title: 'Omega Pitch | Example Site',
      images: [],
    })
    expect(named.page.venues[0]!.name).toBe('Omega Pitch')
    expect(named.page.venues[0]!.prices).toHaveLength(1)
    const none = await x.extract({ url: null, text: 'x', title: null, images: [] })
    expect(none.page).toEqual({ isVenuePage: false, postDate: null, venues: [] })
  })
})
