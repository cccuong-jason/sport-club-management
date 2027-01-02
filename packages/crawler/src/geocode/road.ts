import vocab from '../../config/geocode.vi.json'
import { addressKey } from '../normalize/address'
import { alternation, fold, foldAligned } from '../text'
import { splitStreet } from './street'

/*
 * Do two ways of writing a road name the same road (ADR 0098)? "D. Le Loi", "Duong Le Loi" and
 * "Pho Le Loi" do; "Ton Duc Thang" and "Duc Thang" do not, so names are compared whole.
 */

const words = (list: readonly string[]) => alternation([...list])
const MARKER = new RegExp(`^(?:${words(vocab.roads.markers)})\\s+`)
const NUMBERED = new RegExp(`^(?:${words(vocab.roads.numbered)})\\s+(?=\\d)`)
const ROUTES = Object.entries(vocab.roads.routes).map(
  ([id, names]) => [id, new RegExp(`^(?:${words(names)})\\s*(\\d+)\\s*([a-z]?)\\b`)] as const,
)
const ALIASES = new Map(Object.entries(vocab.roads.aliases))
/** The same markers as people write them: a whole word, or letters with a dot. */
const WRITTEN = /^(?:duong pho|duong|pho)\s+|^(?:dg|d|p)\.\s*/
/** Roads named after a day: "30/4", "30-4" and "30 thang 4". */
const DAY = /\b(\d{1,2})\s*[/-]\s*(\d{1,2})\b/g

/** A road's name to compare: folded, without the words for "road", numbers and days alike. */
export function roadKey(road: string): string {
  let k = addressKey(fold(road).replace(DAY, '$1 thang $2'))
  for (const [id, re] of ROUTES) {
    const bare = k.replace(MARKER, '')
    const m = re.exec(k) ?? re.exec(bare)
    // National road 1 and 1A are one road; people write either.
    if (m) return `${id} ${m[1]}${m[2] === 'a' ? '' : m[2]}`
  }
  for (let before = ''; before !== k;) {
    before = k
    k = k.replace(MARKER, '').replace(NUMBERED, '')
  }
  return (ALIASES.get(k) ?? k).replace(/\b0+(\d)/g, '$1')
}

/**
 * A road that says too little about a place (measured in ADR 0098): a national, provincial or
 * district road runs for kilometres and counts its houses anew in every town, and "road no. 8" is
 * a road in many quarters of one ward.
 */
export const isCommonRoad = (road: string) => /^(?:(?:ql|tl|hl) )?\d+[a-z]?$/.test(roadKey(road))

/**
 * A road as the geocoder should be asked for it: abbreviations written out, and no word for
 * "road" before a name, because the map writes some roads with it and some without.
 */
export function roadQuery(road: string): string {
  const key = roadKey(road)
  const route = /^(ql|tl|hl) (.+)$/.exec(key)
  if (route) {
    const name = vocab.query.routes[route[1] as keyof typeof vocab.query.routes]
    return `${name} ${route[2]!.toUpperCase()}`
  }
  const { chars, folded } = foldAligned(road.trim())
  let at = 0
  for (let m; (m = WRITTEN.exec(folded.slice(at)));) at += m[0].length
  const name = chars.slice(at).join('')
  // A number, a day or a code is nothing without the word.
  return /^(?:so\s+)?\d/.test(folded.slice(at)) || name.length < 4
    ? `${vocab.query.road} ${name}`
    : name
}

export type RoadMatch = 'same' | 'alley' | 'other'

/**
 * Whether the road of an answer is the road asked for. An alley of it ("Ngo 64 Trieu Khuc") is
 * the place only when the address names that alley; any other alley is another street.
 */
export function matchRoad(
  asked: { houseNumber: string | null; road: string },
  found: string,
): RoadMatch {
  const want = roadKey(asked.road)
  if (!want) return 'other'
  if (roadKey(found) === want) return 'same'
  const f = splitStreet(found)
  if (f.alley && f.road && roadKey(f.road) === want && f.houseNumber === asked.houseNumber)
    return 'alley'
  return 'other'
}
