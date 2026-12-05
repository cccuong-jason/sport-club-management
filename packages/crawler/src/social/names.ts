import social from '../../config/social.vi.json'
import { fold } from '../text'
import { contactPhones } from './pii'
import { CUES, VENUE_HANDLE_CUES, VENUE_NAME_PREFIXES } from './vocabulary'

/*
 * A venue name in free text (group posts have no page title): a venue word sequence from
 * config ("pitch", "football pitch", "pitch cluster"...) followed by capitalised words, e.g. the
 * words for "football pitch" + "Thanh Dat". Up to five name words; stops at punctuation, a
 * lowercase word, or a function word from config.
 */

const STOP = new Set(social.nameStopWords)
const MAX_NAME_WORDS = 5

const key = (token: string) => fold(token).replace(/[^a-z0-9]/g, '')
const trailingPunct = /[,.;:!?)(\]["'|/\\-]+$/
const leadingPunct = /^[(["'|-]+/
const capitalised = /^\p{Lu}/u

function nameAt(tokens: string[], at: number): string | null {
  for (const prefix of VENUE_NAME_PREFIXES) {
    if (at + prefix.length >= tokens.length) continue
    const matches = prefix.every((p, j) => {
      const t = tokens[at + j]!
      // Punctuation may end only the last word of the prefix.
      if (j < prefix.length - 1 && trailingPunct.test(t)) return false
      return key(t) === p
    })
    if (!matches || trailingPunct.test(tokens[at + prefix.length - 1]!)) continue
    const name: string[] = []
    for (let k = at + prefix.length; k < tokens.length && name.length < MAX_NAME_WORDS; k++) {
      const raw = tokens[k]!.replace(leadingPunct, '')
      const word = raw.replace(trailingPunct, '')
      if (!word || !capitalised.test(word) || STOP.has(key(word))) break
      name.push(word)
      if (trailingPunct.test(raw)) break
    }
    if (name.length === 0) continue
    const words = [
      ...tokens.slice(at, at + prefix.length).map((t) => t.replace(leadingPunct, '')),
      ...name,
    ]
    return words.join(' ')
  }
  return null
}

/** The first venue name the text states, or null. */
export function venueNameHint(text: string): string | null {
  for (const line of text.split('\n')) {
    const tokens = line.split(/\s+/).filter(Boolean)
    for (let i = 0; i < tokens.length; i++) {
      const name = nameAt(tokens, i)
      if (name) return name
    }
  }
  return null
}

/**
 * True when an account looks like a venue's (TikTok search results): a venue word in the handle
 * or the nickname, or a bio that names a venue and gives a booking number. A person who only
 * says they like football is not a venue.
 */
export function looksLikeVenueAccount(a: {
  handle: string
  nickname: string | null
  bio: string | null
}): boolean {
  const handle = a.handle.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (VENUE_HANDLE_CUES.some((c) => handle.includes(c))) return true
  if (CUES.venueAccount(fold(a.nickname ?? ''))) return true
  const bio = a.bio ?? ''
  return (
    CUES.venueAccount(fold(bio)) &&
    contactPhones(bio, { venueOwned: true, venueName: null }).size > 0
  )
}
