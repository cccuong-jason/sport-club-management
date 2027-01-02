import { detectSports } from '../normalize/sport'
import vocab from '../../config/geocode.vi.json'
import { addressKey } from '../normalize/address'
import { alternation, foldAligned } from '../text'

/* A venue's name as the map may have it (ADR 0098). */

const GENERIC = new RegExp(`\\b(?:${alternation(vocab.genericNames)})\\b`, 'g')
/** The words that are the venue's own. Phrases go, not words: "long" is also in "Thang Long". */
const own = (name: string) => addressKey(name).replace(GENERIC, ' ').split(' ').filter(Boolean)

/**
 * Is a mapped place the venue? Its own words, without "football pitch" and the like, must all be
 * in the other name, and numbers must be equal: "Dam Hong 1" is not "Dam Hong 2". A
 * sport named by both must be the same.
 */
export function sameVenueName(venue: string, found: string): boolean {
  // A badminton hall and a football pitch of one name are two places.
  const sports = detectSports(venue)
  const others = detectSports(found)
  if (sports.length > 0 && others.length > 0 && !sports.some((x) => others.includes(x)))
    return false
  const a = new Set(own(venue))
  const b = new Set(own(found))
  if (![...b].some((w) => /[a-z]{2}/.test(w))) return false
  const numbers = (s: Set<string>) =>
    [...s]
      .filter((w) => /\d/.test(w))
      .sort()
      .join(' ')
  if (numbers(a) !== numbers(b)) return false
  const [few, many] = a.size <= b.size ? [a, b] : [b, a]
  return few.size > 0 && [...few].every((w) => many.has(w))
}

const FILLER = new RegExp(`\\s(?:${alternation(vocab.nameFillers)})(?=\\s|$)`, 'g')

/**
 * The name to ask for. A geocoder finds a place only when its name has every word asked for, so
 * what people add ("da", "mini", "co nhan tao", a part after a dash) is left out; the judging
 * compares the whole names.
 */
export function venueNameQuery(name: string): string {
  const whole = name.trim()
  const [first] = whole.split(/\s+-\s+|\s*\(/)
  const text = first && own(first).length > 0 ? first : whole
  const { chars, folded } = foldAligned(text)
  let out = ''
  let at = 0
  for (const m of folded.matchAll(FILLER)) {
    out += chars.slice(at, m.index).join('')
    at = m.index + m[0].length
  }
  return (out + chars.slice(at).join('')).trim()
}
