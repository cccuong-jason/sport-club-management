import type { PitchType, PriceValue } from '@scm/contract'
import vocabulary from '../../config/vocabulary.vi.json'
import { alternation, fold } from '../text'
import { dayTypeOf, parseDays, stripDays } from './days'
import { detectPitchTypes, stripPitchTypes } from './pitch'
import { parseTimeRange, stripTimeRanges } from './time'

const M = vocabulary.money
const U = vocabulary.units

export type PriceUnit = keyof typeof U

export type ParsedAmount = {
  amountVnd: number
  /** Upper end when the text gives a range ("500-700k"). */
  amountMaxVnd: number | null
  /** Per what. null when the text does not say. */
  unit: PriceUnit | null
  /** "250" on a price board means 250.000 VND; true when we assumed that. */
  implicitThousands: boolean
}

const THOUSAND = alternation(M.thousand)
const MILLION = alternation(M.million)
const CURRENCY = alternation(M.currency)
const UNIT_WORDS = Object.entries(U).flatMap(([unit, words]) =>
  words.map((w) => ({ unit: unit as PriceUnit, w })),
)
const UNIT = alternation(UNIT_WORDS.map((u) => u.w))

const EN_DASH = String.fromCodePoint(0x2013)

/** A number with an optional multiplier: 650k, 650.000d, 1,5 trieu, 6tr5, 1.200.000 vnd. */
const NUMBER = `(\\d{1,3}(?:[.,\\s]\\d{3})+(?!\\d)|\\d+(?:[.,]\\d+)?)`
const MULT = `(?:\\s*(${MILLION})(\\d{1,3})?(?![a-z])|\\s*(${THOUSAND})(?![a-z]))?`
const AMOUNT = `${NUMBER}${MULT}\\s*(?:(${CURRENCY})(?![a-z]))?`
const PRICE = new RegExp(
  `(?<![\\d.,])(?:${NUMBER}\\s*(?:(${MILLION})|(${THOUSAND}))?\\s*(?:-|den|~|${EN_DASH})\\s*)?${AMOUNT}` +
    `(?:\\s*(?:\\/|moi|per|cho)\\s*(?:1\\s*)?(${UNIT})(?![a-z]))?`,
  'g',
)
const UNIT_OF = new Map(UNIT_WORDS.map((u) => [u.w, u.unit]))

function toNumber(raw: string, hasMultiplier: boolean): number {
  if (/^\d{1,3}(?:[.,\s]\d{3})+$/.test(raw) && !(hasMultiplier && /^\d+[.,]\d{3}$/.test(raw))) {
    return Number(raw.replace(/[.,\s]/g, '')) // thousands separators
  }
  return Number(raw.replace(',', '.')) // decimal comma
}

type Match = { value: ParsedAmount; at: number; explicit: boolean }

function* amounts(s: string): Generator<Match> {
  for (const m of s.matchAll(PRICE)) {
    const [
      ,
      lowRaw,
      lowMillion,
      lowThousand,
      numRaw,
      million,
      millionTail,
      thousand,
      currency,
      unitWord,
    ] = m
    let factor = 1
    let implicit = false
    if (million) factor = 1_000_000
    else if (thousand) factor = 1_000
    const base = toNumber(numRaw!, Boolean(million || thousand))
    let amount = base * factor
    // "6tr5" = 6.5 million, "1tr25" = 1.25 million.
    if (million && millionTail) amount += Number(`0.${millionTail}`) * 1_000_000
    const explicit = Boolean(million || thousand || currency || unitWord)
    if (!million && !thousand && !currency && base > 0 && base < 10_000) {
      amount = base * 1_000
      implicit = true
    }
    let max: number | null = null
    if (lowRaw) {
      const lowFactor = lowMillion ? 1_000_000 : lowThousand ? 1_000 : implicit ? 1_000 : factor
      const low = toNumber(lowRaw, Boolean(lowMillion || lowThousand)) * lowFactor
      if (low > 0 && low < amount) {
        max = amount
        amount = low
      }
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) continue
    yield {
      at: m.index,
      explicit,
      value: {
        amountVnd: Math.round(amount),
        amountMaxVnd: max === null ? null : Math.round(max),
        unit: unitWord ? (UNIT_OF.get(unitWord) ?? null) : null,
        implicitThousands: implicit,
      },
    }
  }
}

/**
 * Parses the first price in a short string: "650k", "650.000d/h", "1tr2" per
 * match, "6tr5" per month (unit 'month'), "500-700k". Null when there is none.
 */
export function parseAmount(raw: string): ParsedAmount | null {
  const s = fold(raw)
  for (const m of amounts(s)) return m.value
  return null
}

/** Only hourly and per-match prices fit the contract; monthly and other rates do not. */
export function contractUnit(unit: PriceUnit | null): 'hour' | 'match' | null {
  return unit === 'hour' || unit === 'match' ? unit : null
}

export type PriceLine = {
  pitchTypes: PitchType[]
  dayType: 'weekday' | 'weekend' | 'any'
  from: string
  to: string
  /** False when the line gave no time range and from/to default to the whole day. */
  hasTime: boolean
  amount: ParsedAmount
}

/**
 * Parses one line of a price board, e.g. pitch 7, "T2-T6", "17h-22h", "650k/h".
 * Times, days and pitch sizes are read first and taken out, so their digits
 * are not mistaken for prices.
 */
export function parsePriceLine(raw: string): PriceLine | null {
  const s = fold(raw)
  const pitchTypes = detectPitchTypes(s)
  const noPitch = stripPitchTypes(s)
  const time = parseTimeRange(noPitch)
  const days = parseDays(noPitch)
  const rest = stripDays(stripTimeRanges(noPitch))
  const found = [...amounts(rest)]
  const best = found.find((f) => f.explicit) ?? (found.length === 1 ? found[0] : undefined)
  if (!best) return null
  return {
    pitchTypes,
    dayType: dayTypeOf(days),
    from: time?.from ?? '00:00',
    to: time?.to ?? '24:00',
    hasTime: Boolean(time),
    amount: best.value,
  }
}

/**
 * Turns a price line into contract price values (one per pitch type), or an
 * empty list when the rate is not hourly or per match. `defaultUnit` applies
 * when the line does not say (price boards often state "/h" once in a header).
 */
export function toPriceValues(line: PriceLine, defaultUnit: 'hour' | 'match' | null): PriceValue[] {
  const unit = line.amount.unit === null ? defaultUnit : contractUnit(line.amount.unit)
  if (!unit) return []
  const types: PitchType[] = line.pitchTypes.length ? line.pitchTypes : ['other']
  return types.map((pitchType) => ({
    pitchType,
    dayType: line.dayType,
    from: line.from,
    to: line.to,
    amountVnd: line.amount.amountVnd,
    unit,
  }))
}
