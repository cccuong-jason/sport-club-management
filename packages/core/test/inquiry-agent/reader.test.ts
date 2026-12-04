import { observationField, type AgentSlot } from '@scm/contract'
import { describe, expect, test, vi } from 'vitest'
import rulesJson from '../../config/inquiry-agent-rules.vi.json'
import {
  AGENT_RULES_READER,
  AGENT_SLOT_FIELDS,
  DEFAULT_AGENT_RULES,
  combineAgentReaders,
  hasOptOutPhrase,
  parseAgentRules,
  readByRules,
  rulesAgentReader,
  slotOfField,
  type AgentReadContext,
  type AgentReader,
  type AgentReading,
} from '../../src/inquiry-agent/domain'

const cp = (...points: number[]) => String.fromCodePoint(...points)
/** "Dung lam phien nua" written with its diacritics (built from code points). */
const DONT_BOTHER = `${cp(0x110, 0x1eeb)}ng l${cp(0xe0)}m phi${cp(0x1ec1)}n n${cp(0x1eef)}a`

const ctx = (texts: string[], history: string[] = []): AgentReadContext => ({
  venueName: 'Pitch A',
  history: history.map((text) => ({ author: 'agent', text, at: '2026-12-04T03:00:00.000Z' })),
  newMessages: texts.map((text) => ({ author: 'venue', text, at: '2026-12-04T03:05:00.000Z' })),
  pendingSlots: ['operating'],
})

describe('rules file', () => {
  test('parses, and every opt-out phrase is unambiguous without accents', () => {
    expect(parseAgentRules(rulesJson)).toEqual(DEFAULT_AGENT_RULES)
    for (const p of DEFAULT_AGENT_RULES.optOutPhrases) {
      expect(p, p).toMatch(/\b(nua|lam phien|spam|khong muon|stop|xoa so)\b/)
    }
  })

  const base = () => ({
    optOutPhrases: ['stop'],
    acknowledgePhrases: ['ok'],
    laterPhrases: ['de sau'],
  })
  test.each<[string, unknown, RegExp]>([
    ['null', null, /optOutPhrases must be a non-empty array/],
    [
      'missing list',
      { ...base(), laterPhrases: undefined },
      /laterPhrases must be a non-empty array/,
    ],
    [
      'empty list',
      { ...base(), acknowledgePhrases: [] },
      /acknowledgePhrases must be a non-empty array/,
    ],
    [
      'non-string',
      { ...base(), optOutPhrases: [1] },
      /optOutPhrases has an entry that is not folded ASCII/,
    ],
    ['upper case', { ...base(), optOutPhrases: ['Stop'] }, /not folded ASCII/],
    ['double space', { ...base(), laterPhrases: ['de  sau'] }, /not folded ASCII/],
    ['punctuation', { ...base(), laterPhrases: ['de-sau'] }, /not folded ASCII/],
    ['accents', { ...base(), laterPhrases: [`d${cp(0x1ec3)} sau`] }, /not folded ASCII/],
  ])('refuses: %s', (_name, json, error) => {
    expect(() => parseAgentRules(json)).toThrowError(error)
  })
})

describe('slots and fields', () => {
  test('slotOfField', () => {
    expect(slotOfField('status')).toBe('operating')
    expect(slotOfField('pitch_types')).toBe('pitch_types')
    expect(slotOfField('pitch_count')).toBe('pitch_types')
    expect(slotOfField('price')).toBe('prices')
    expect(slotOfField('opening_hours')).toBe('opening_hours')
    expect(slotOfField('phone')).toBe('booking_contact')
    expect(slotOfField('zalo')).toBe('booking_contact')
    for (const f of ['name', 'address', 'location', 'website', 'surface', 'photo'] as const) {
      expect(slotOfField(f)).toBeNull()
    }
  })

  test('every slot field is an observation field, each in one slot only', () => {
    const all = Object.values(AGENT_SLOT_FIELDS).flat()
    expect(new Set(all).size).toBe(all.length)
    for (const f of all) expect(observationField.options).toContain(f)
    for (const [slot, fields] of Object.entries(AGENT_SLOT_FIELDS)) {
      for (const f of fields) expect(slotOfField(f)).toBe(slot as AgentSlot)
    }
  })
})

describe('readByRules', () => {
  const read = (...texts: string[]) => readByRules(texts)
  const status = (value: string) => ({
    intent: 'answer',
    answers: [{ field: 'status', value, confidence: 0.7 }],
    declined: [],
    reader: AGENT_RULES_READER,
  })

  test('opt-out wins over everything, with or without accents', () => {
    expect(read('Stop!')).toEqual({
      intent: 'opt_out',
      answers: [],
      declined: [],
      reader: AGENT_RULES_READER,
    })
    expect(read('van hoat dong', DONT_BOTHER).intent).toBe('opt_out')
    expect(read('nham so roi, dung nhan tin nua').intent).toBe('opt_out')
    expect(hasOptOutPhrase(DONT_BOTHER)).toBe(true)
    expect(hasOptOutPhrase('Pitch is open, stop by anytime')).toBe(true)
  })

  test('words merely containing an opt-out phrase do not count', () => {
    expect(hasOptOutPhrase('nonstop')).toBe(false)
    expect(hasOptOutPhrase('stopped')).toBe(false)
    expect(hasOptOutPhrase('')).toBe(false)
  })

  test('the folded "dung" alone is not an opt-out (it also means "correct")', () => {
    expect(read('dung roi').intent).toBe('answer')
    expect(read('dung').intent).toBe('unclear')
  })

  test('wrong number', () => {
    expect(read('Nham so roi a')).toEqual({
      intent: 'wrong_number',
      answers: [],
      declined: [],
      reader: AGENT_RULES_READER,
    })
    // With another hit, the rules cannot tell.
    expect(read('nham so, san dong cua lau roi').intent).toBe('unclear')
  })

  test('open, closed, temporarily closed', () => {
    expect(read('San van hoat dong binh thuong')).toEqual(status('open'))
    expect(read('San da dong cua roi')).toEqual(status('closed'))
    expect(read('Dang tam nghi de sua')).toEqual(status('temporarily_closed'))
    expect(read('ngung kinh doanh', 'tam nghi').intent).toBe('answer')
    expect(read('ngung kinh doanh', 'tam nghi').answers[0]!.value).toBe('closed')
  })

  test('contradictions and negations are unclear', () => {
    expect(read('van hoat dong nhung tam nghi tuan nay').intent).toBe('unclear')
    expect(read('van mo cua', 'da dong cua').intent).toBe('unclear')
    expect(read('khong dong cua').intent).toBe('unclear')
  })

  test('a bare acknowledgement or "later" counts only as the whole message', () => {
    expect(read('OK!').intent).toBe('acknowledge')
    expect(read('ok', 'Da').intent).toBe('acknowledge')
    expect(read('  ', 'vang').intent).toBe('acknowledge')
    expect(read('dang ban').intent).toBe('later')
    expect(read('Dang ban!', 'de sau').intent).toBe('later')
    expect(read('ok', 'dang ban').intent).toBe('unclear')
    expect(read('ok, gia bao nhieu').intent).toBe('unclear')
  })

  test('nothing readable is unclear', () => {
    expect(read().intent).toBe('unclear')
    expect(read('').intent).toBe('unclear')
    expect(read('San co may san 7?').intent).toBe('unclear')
  })

  test('custom rules', () => {
    const rules = { optOutPhrases: ['halt'], acknowledgePhrases: ['fine'], laterPhrases: ['soon'] }
    expect(readByRules(['halt now'], rules).intent).toBe('opt_out')
    expect(readByRules(['stop'], rules).intent).toBe('unclear')
    expect(readByRules(['Fine.'], rules).intent).toBe('acknowledge')
    expect(readByRules(['soon'], rules).intent).toBe('later')
  })
})

describe('readers', () => {
  test('the rules reader reads the new messages only', async () => {
    const r = rulesAgentReader()
    expect(r.id).toBe(AGENT_RULES_READER)
    expect((await r.read(ctx(['ok'], ['stop'])))!.intent).toBe('acknowledge')
    const custom = rulesAgentReader({
      optOutPhrases: ['halt'],
      acknowledgePhrases: ['ok'],
      laterPhrases: ['soon'],
    })
    expect((await custom.read(ctx(['halt'])))!.intent).toBe('opt_out')
  })

  const model = (reading: AgentReading | null | Error): AgentReader & { calls: number } => {
    const m = {
      id: 'model-v1',
      calls: 0,
      read: vi.fn(async () => {
        m.calls++
        if (reading instanceof Error) throw reading
        return reading
      }),
    }
    return m
  }
  const byModel: AgentReading = {
    intent: 'answer',
    answers: [{ field: 'price', value: { amount: 300000 }, confidence: 0.9 }],
    declined: ['opening_hours'],
    reader: 'model-v1',
  }

  test('without a model the rules decide', async () => {
    const r = combineAgentReaders(rulesAgentReader(), null)
    expect(r.id).toBe(AGENT_RULES_READER)
    expect((await r.read(ctx(['dang ban'])))!.intent).toBe('later')
  })

  test('the rules opt-out wins; the model is not asked', async () => {
    const m = model(byModel)
    const r = combineAgentReaders(rulesAgentReader(), m)
    expect(r.id).toBe(`${AGENT_RULES_READER}+model-v1`)
    expect((await r.read(ctx([DONT_BOTHER])))!.intent).toBe('opt_out')
    expect(m.calls).toBe(0)
  })

  test('otherwise the model decides, also over a clear rules reading', async () => {
    const m = model(byModel)
    const r = combineAgentReaders(rulesAgentReader(), m)
    expect(await r.read(ctx(['van hoat dong, 300k mot gio']))).toEqual(byModel)
    expect(m.calls).toBe(1)
  })

  test('the model opt-out stands', async () => {
    const r = combineAgentReaders(
      rulesAgentReader(),
      model({ ...byModel, intent: 'opt_out', answers: [] }),
    )
    expect((await r.read(ctx(['xin dung lien lac'])))!.intent).toBe('opt_out')
  })

  test('a model without a key (null) falls back to the rules', async () => {
    const r = combineAgentReaders(rulesAgentReader(), model(null))
    expect((await r.read(ctx(['ok'])))!).toMatchObject({
      intent: 'acknowledge',
      reader: AGENT_RULES_READER,
    })
  })

  test('a model outage propagates (the turn is retried later)', async () => {
    const r = combineAgentReaders(rulesAgentReader(), model(new Error('overloaded')))
    await expect(r.read(ctx(['gia bao nhieu']))).rejects.toThrowError('overloaded')
  })

  test('a rules reader that does not answer is a bug', async () => {
    const broken: AgentReader = { id: 'broken', read: async () => null }
    await expect(combineAgentReaders(broken, null).read(ctx(['ok']))).rejects.toThrowError(
      /always answers/,
    )
  })
})
