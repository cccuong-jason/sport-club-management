import vocab from '../../config/geocode.vi.json'
import { alternation, foldAligned } from '../text'

/*
 * The street part of a Vietnamese address (ADR 0037, 0098): "so 12-14" is house 12, "12/3A" is
 * the alley at house 12, "Ngo 5 Lang Ha" / "Ng. 5" / "hem" / "kiet" is the alley at house 5 of
 * that road. "KP. 3", "To 8", "Ap 3A" name a quarter, not a road.
 */

const HOUSE_PREFIX = new RegExp(`^(?:${alternation(vocab.houseNumberPrefixes)})\\s+(?=\\d)`)
const ALLEY = new RegExp(
  `^(?:(?:${alternation(vocab.alleyMarkers)})\\s*|(?:${alternation(vocab.alleyAbbreviations)})\\.\\s*)(?:so\\s+)?(?=\\d)`,
)
/** "12", "12A", "12-14", "12 - 14B", "12/3A", "12/3/5": the first number is the one on the road. */
const NUMBER = /^(\d{1,5}[a-z]?)((?:\s*[-/]\s*\d{1,5}[a-z]?)*)(?:\s+|,\s*|$)/
/** "C19/10", "B3-21", "D22": a plot number. It is on no road's count, so it is dropped. */
const PLOT = /^[a-z]{1,2}\d{1,4}[a-z]?\d?(?:\s*[-/]\s*[a-z]?\d{1,5}[a-z]?\d?)*(?:\s+|$)/
const NOT_A_ROAD = new RegExp(
  `^(?:(?:${alternation(vocab.notRoads)})(?:[.\\s\\d]|$)|(?:${alternation(vocab.notRoadsWithNumber)})[.\\s]*[a-z]?\\d)`,
)
/** A quarter in front of the road: "To 8 P. Tu Hoang". */
const QUARTER_FIRST = /^(?:to|kp|khu pho|ap)\.?\s*\d{1,3}[a-z]?\s+(?=(?:duong|pho|d\.|p\.)\s*[a-z])/
const ROAD_MARKER =
  /^(?:duong|pho)\s|^(?:d|p|dg)\.|^(?:ql|dt|tl|hl|quoc lo|tinh lo|huong lo)[\s.]*\d/

export type Street = {
  houseNumber: string | null
  road: string | null
  /** The number is an alley's, or a house in one: the house stands off the road. */
  alley: boolean
  /**
   * More than one slash ("53/564/32"): far from the road, and people write the parts in either
   * order, so no number in it is sure to be the one on the road.
   */
  deep: boolean
}

/** Splits one street segment into house number and road. */
export function splitStreet(segment: string): Street {
  const { chars, folded } = foldAligned(segment.trim())
  let at = 0
  const prefix = HOUSE_PREFIX.exec(folded)
  if (prefix) at = prefix[0].length
  const alley = ALLEY.exec(folded.slice(at))
  if (alley) at += alley[0].length
  const num = NUMBER.exec(folded.slice(at))
  if (!num)
    return { houseNumber: null, road: chars.join('').trim() || null, alley: false, deep: false }
  // "28 Ng. 1103 Quang Trung": house 28 of the alley at number 1103.
  const rest = folded.slice(at + num[0].length)
  if (!alley && ALLEY.test(rest)) return splitStreet(chars.slice(at + num[0].length).join(''))
  const houseNumber = chars
    .slice(at, at + num[1]!.length)
    .join('')
    .toUpperCase()
  const road = chars
    .slice(at + num[0].length)
    .join('')
    .replace(/^[\s,.-]+/, '')
    .trim()
  const slashes = num[2]!.split('/').length - 1
  return {
    houseNumber,
    road: road || null,
    alley: alley !== null || slashes > 0,
    deep: slashes > 1,
  }
}

/** What is in brackets, and quarters or plots before the road, say nothing about the road. */
function tidy(segment: string): string {
  const s = segment.replace(/\s*\(.*$/, '').trim()
  const { chars, folded } = foldAligned(s)
  const cut = QUARTER_FIRST.exec(folded) ?? (ROAD_MARKER.test(folded) ? null : PLOT.exec(folded))
  return cut ? chars.slice(cut[0].length).join('').trim() : s
}

/**
 * House number and road of an address's street part. The segment with a number or an alley before
 * a road wins, then one that says it is a road, then the last one that is not a quarter, an
 * estate or a landmark.
 */
export function readStreet(street: string | null): Street {
  const none: Street = { houseNumber: null, road: null, alley: false, deep: false }
  const read = (street ?? '')
    .split(/\s*,\s*/)
    .map(tidy)
    .filter(Boolean)
    .map((text, i, all) => {
      const s = splitStreet(text)
      // "12, Le Loi": the number stands alone, its road is the next segment.
      if (s.houseNumber && !s.road && all[i + 1]) {
        const next = splitStreet(all[i + 1]!)
        if (!next.houseNumber) return { text, s: { ...s, road: next.road } }
      }
      return { text, s }
    })
    .filter(({ s }) => s.road && !NOT_A_ROAD.test(foldAligned(s.road).folded))
  const numbered = read.find(({ s }) => s.houseNumber)
  const marked = read.find(({ text }) => ROAD_MARKER.test(foldAligned(text).folded))
  return (numbered ?? marked ?? read.at(-1))?.s ?? none
}
