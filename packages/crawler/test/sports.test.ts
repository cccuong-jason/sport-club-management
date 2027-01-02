import { describe, expect, test } from 'vitest'
import { isDemoName } from '../src/extract/placeholder'
import { anthropicExtractor } from '../src/extract/anthropic'
import { llmExtractor } from '../src/extract/llm-extractor'
import * as v2 from '../src/extract/prompt-v2'
import { rulesExtractor } from '../src/extract/rules'
import { pageToCandidates } from '../src/extract/to-candidates'
import type { ReadPage, SportFacts } from '../src/extract/types'
import { openAiCompatibleProvider } from '../src/llm'
import {
  detectSports,
  findCourtCounts,
  normalizeCourtSurface,
  normalizeCover,
  priceTermReason,
} from '../src/normalize'
import type { RawDocument } from '../src/sources/types'
import { fold } from '../src/text'
import { fakeFetch, fixtureJson, json, now, stored } from './helpers'
import cases from './fixtures/sport-cases.json'

const KEY = 'sk-test-not-a-real-key'
const recorded = () => fixtureJson<Record<string, unknown>>('anthropic-extract-v2-response.json')
const text = (r: Record<string, unknown>) =>
  (r.content as { type: string; text?: string }[]).find((b) => b.type === 'text')!.text!

const doc = stored({
  source: 'web_page',
  sourceRef: 'https://kappa.example/',
  url: 'https://kappa.example/',
  kind: 'html',
  contentType: 'text/html',
  bytes: new Uint8Array(),
  httpStatus: 200,
  fetchedAt: now().toISOString(),
  publishedAt: null,
} satisfies RawDocument)

const values = (c: { observations: { field: string; value: unknown }[] }, field: string) =>
  c.observations.filter((o) => o.field === field).map((o) => o.value)

const input = { url: 'https://kappa.example/', text: 'Kappa', title: 'Kappa', images: [] }

describe('sport vocabulary', () => {
  test.each(cases.sports)('sports in %j', (raw, want) => {
    expect(detectSports(raw as string)).toEqual(want)
  })
  test('a bridge called Long is not badminton when the text has its marks', () => {
    expect(detectSports('C\u1ea7u Long Bi\u00ean')).toEqual([])
    expect(detectSports('S\u00e2n C\u1ea7u L\u00f4ng Long Bi\u00ean')).toEqual(['badminton'])
    expect(detectSports('San Cau Long 79')).toEqual(['badminton'])
    // "bong" belongs to the tennis here; it is no football pitch.
    expect(detectSports('San bong tennis Khong quan')).toEqual(['tennis'])
    expect(isDemoName('Thi c\u00f4ng s\u00e2n b\u00f3ng mini')).toBe(true)
  })
  test.each(cases.counts as [string, Record<string, number>][])(
    'court counts in %j',
    (raw, want) => {
      expect(Object.fromEntries(findCourtCounts(raw))).toEqual(want)
    },
  )
  test.each(cases.surfaces)('surface %j for %s', (raw, sport, want) => {
    expect(normalizeCourtSurface(raw, sport as 'tennis')).toBe(want)
  })
  test.each(cases.covers)('cover %j', (raw, want) => {
    expect(normalizeCover(raw)).toBe(want)
  })
  test.each(cases.terms)('price terms %j', (raw, want) => {
    expect(priceTermReason(raw!)).toBe(want)
  })
})

describe('prompt v2 with Claude Opus 5.6', () => {
  test('sends the model, effort and output cap it was given, and nothing the API refuses', async () => {
    const f = fakeFetch(() => json(recorded()))
    const x = anthropicExtractor({
      apiKey: KEY,
      model: 'claude-opus-5-6',
      effort: 'medium',
      maxOutputTokens: 12_000,
      fetch: f,
      maxRetries: 0,
    })
    expect(x.id).toBe('llm-opus-5.6@prompt-v2')
    expect(x.estimateTokens(input)).toBeGreaterThan(12_000)
    const r = await x.extract(input)
    expect(r.usage).toEqual({ inputTokens: 3100, outputTokens: 1450 })
    const body = JSON.parse(String(f.calls[0]!.init!.body)) as Record<string, unknown> & {
      output_config: { effort: string; format: { schema: unknown } }
    }
    expect(body).toMatchObject({ model: 'claude-opus-5-6', max_tokens: 12_000 })
    expect(body.output_config.effort).toBe('medium')
    expect(JSON.stringify(body.output_config.format.schema)).toContain('"cover"')
    for (const k of ['thinking', 'temperature', 'top_p', 'top_k', 'tool_choice']) {
      expect(body).not.toHaveProperty(k)
    }
    expect(JSON.stringify(body)).not.toContain(KEY)
  })

  test('a rejected schema is retryable; broken JSON still reports the tokens it cost', async () => {
    const run = (over: object) =>
      anthropicExtractor({
        apiKey: KEY,
        fetch: fakeFetch(() => json({ ...recorded(), ...over })),
        maxRetries: 0,
      })
        .extract(input)
        .catch((e: unknown) => e)
    const usage = { inputTokens: 3100, outputTokens: 1450 }
    expect(await run({ stop_reason: 'schema_enforcement_failed' })).toMatchObject({
      code: 'llm_schema_failed',
      retryable: true,
      usage,
    })
    expect(await run({ content: [{ type: 'text', text: '{"isVenuePage": tr' }] })).toMatchObject({
      code: 'llm_invalid_output',
      retryable: false,
      usage,
    })
  })

  test('facts stay under their sport; the normalizers convert, drop and count', async () => {
    const page = v2.toReadPage(v2.ExtractedPageV2.parse(JSON.parse(text(recorded()))))
    const r = pageToCandidates(doc, page, 'llm-opus-5.6@prompt-v2', '')
    expect(r.candidates).toHaveLength(1)
    const c = r.candidates[0]!
    expect(new Set(c.observations.map((o) => o.extractor))).toEqual(
      new Set(['llm-opus-5.6@prompt-v2']),
    )
    expect(values(c, 'sport')).toEqual([
      { sport: 'badminton', attr: 'offered', value: true },
      { sport: 'badminton', attr: 'courts', value: 8 },
      { sport: 'badminton', attr: 'surface', value: 'synthetic_mat' },
      { sport: 'badminton', attr: 'cover', value: 'indoor' },
      { sport: 'pickleball', attr: 'offered', value: true },
      { sport: 'pickleball', attr: 'courts', value: 4 },
      { sport: 'pickleball', attr: 'surface', value: 'acrylic' },
      { sport: 'pickleball', attr: 'cover', value: 'covered' },
      {
        sport: 'pickleball',
        attr: 'hours',
        value: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '06:00', close: '22:00' }],
      },
      { sport: 'football', attr: 'offered', value: true },
    ])
    const rows = (values(c, 'price') as { sport?: string; amountVnd: number }[]).map((p) => [
      p.sport ?? null,
      p.amountVnd,
    ])
    expect(rows).toEqual([
      ['badminton', 80_000],
      ['badminton', 120_000],
      ['pickleball', 150_000],
      [null, 500_000],
    ])
    expect(values(c, 'pitch_types')).toEqual([['7']])
    expect(values(c, 'pitch_count')).toEqual([2])
    expect(values(c, 'surface')).toEqual(['artificial_grass'])
    expect(r.skipped.sort()).toEqual([
      'no_supported_sport',
      'placeholder_venue',
      'price_fixed_schedule',
      'price_per_person',
      'sport_unsupported',
      'sport_unsupported',
    ])
  })

  test('an OpenAI-compatible endpoint reads with the same prompt and the same id', async () => {
    const f = fakeFetch(() =>
      json({
        choices: [{ finish_reason: 'stop', message: { content: text(recorded()) } }],
        usage: { prompt_tokens: 3000, completion_tokens: 900 },
      }),
    )
    const x = llmExtractor({
      provider: openAiCompatibleProvider({
        baseUrl: 'https://gateway.example/v1',
        apiKey: KEY,
        model: 'anthropic/claude-opus-5.6',
        fetch: f,
      }),
      maxInputChars: 3,
    })
    expect(x.id).toBe('llm-opus-5.6@prompt-v2')
    const r = await x.extract(input)
    expect(r).toMatchObject({
      truncated: true,
      usage: { inputTokens: 3000, outputTokens: 900 },
    })
    expect(r.page.venues[0]!.sports).toHaveLength(4)
    const off = llmExtractor({
      provider: openAiCompatibleProvider({ baseUrl: undefined, apiKey: undefined, model: 'm' }),
    })
    expect(off.availability()).toEqual({ enabled: false, code: 'extractor_not_configured' })
  })
})

describe('mapping without a stated sport', () => {
  const page = (sports: string[], rows: string[]): ReadPage => ({
    isVenuePage: true,
    postDate: null,
    venues: [
      {
        name: 'Mu Sports',
        address: null,
        phones: [],
        zalo: [],
        website: null,
        prices: rows.map((t) => ({ text: t, pitch: null, days: null, time: null, amount: t })),
        openingHours: null,
        pitchTypes: [],
        pitchCount: null,
        surface: null,
        lighting: null,
        parking: null,
        statusNotice: null,
        confidence: 0.8,
        sports: sports.map((sport): SportFacts => ({
          sport,
          courts: null,
          surface: null,
          cover: null,
          hours: null,
          pitchSizes: [],
          prices: [],
        })),
      },
    ],
  })

  test('one sport takes the rows; with two, a row that names none is dropped', () => {
    const one = pageToCandidates(doc, page(['tennis'], ['17h-22h 200k/h']), 'x', '')
    expect(values(one.candidates[0]!, 'price')).toMatchObject([{ sport: 'tennis' }])
    const two = pageToCandidates(
      doc,
      page(['tennis', 'badminton'], ['17h-22h 200k/h', 'cau long 5h-17h 80k/h']),
      'x',
      '',
    )
    expect(values(two.candidates[0]!, 'price')).toMatchObject([
      { sport: 'badminton', amountVnd: 80_000 },
    ])
    expect(two.skipped).toEqual(['price_sport_unknown'])
  })
})

describe('rules-v3', () => {
  const read = async (title: string, body: string) => {
    const html = `<html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`
    return rulesExtractor().extract({
      url: 'https://x.example/',
      title,
      text: `${title}\n${body.replace(/<[^>]+>/g, '\n')}`,
      html,
      images: [],
    })
  }

  test('a badminton page is a venue with its sport and its count', async () => {
    const r = await read(
      'San cau long Nu',
      '<p>Dia chi: 1 Example, Quan 7</p><p>Cum 6 san cau long</p><p>5h-17h: 80k/h</p>',
    )
    expect(r.page.isVenuePage).toBe(true)
    const m = pageToCandidates(doc, r.page, 'rules-v3', '')
    expect(values(m.candidates[0]!, 'sport')).toEqual([
      { sport: 'badminton', attr: 'offered', value: true },
      { sport: 'badminton', attr: 'courts', value: 6 },
    ])
    expect(values(m.candidates[0]!, 'price')).toMatchObject([
      { sport: 'badminton', amountVnd: 80_000 },
    ])
    expect(values(m.candidates[0]!, 'pitch_types')).toEqual([])
  })

  test('a football page whose menu mentions tennis stays a football page', async () => {
    const r = await read('San bong Xi', '<p>Tennis</p><p>San 7: 17h-22h 500k/h</p>')
    expect(r.page.venues[0]!.sports).toBeUndefined()
    const m = pageToCandidates(doc, r.page, 'rules-v3', '')
    expect(values(m.candidates[0]!, 'sport')).toEqual([])
    expect(fold(String(values(m.candidates[0]!, 'name')[0]))).toBe('san bong xi')
  })

  test('a page about no sport at all is not a venue page', async () => {
    expect((await read('Khach san Omicron', '<p>Phong 500k</p>')).page.isVenuePage).toBe(false)
  })
})
