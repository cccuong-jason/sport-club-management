import { z } from 'zod'
import { findVnPhones } from '@scm/contract'
import { alternation } from '../text'
import { accentReader, bounded, has } from './words'

/*
 * People write their own name, number and offers into the name or the address of a place
 * (ADR 0073, section 5). Such a text is never trimmed: what is left of it can still name the
 * person. The caller drops the address, or holds the record back. Pure; the words are data
 * (config/overture.json).
 */

const Words = z.array(z.string().regex(/^[a-z0-9 ]+$/)).min(1)

export const TextRules = z.object({
  spelling: z.record(z.string(), z.array(z.string()).min(1)),
  linkEndings: z.array(z.string().regex(/^[a-z]{2,10}$/)).min(1),
  contact: Words,
  person: Words,
  advert: Words,
  map: Words,
  wrong: Words,
})
export type TextRules = z.infer<typeof TextRules>

export type ContactKind = 'phone' | 'email' | 'link' | 'contact' | 'person' | 'advert'

/**
 * Digits that are no house number: eight or more that start like a phone number (0 or 84), or
 * without a break, or nine in three even groups. A valid number is not asked for: a mistyped one
 * is still somebody's. "23 24-25-26" is a row of houses, "21.055848" a coordinate.
 */
const LONG_NUMBER =
  /(?<!\d)(?:\+?\(?(?:0|84)(?:[\s.\-_()]{0,2}\d){7,}|\d{8,}|[35789]\d{2}([\s.-])\d{3}\1\d{3}(?!\d))/
/** A service number (1800 / 1900 and four digits or more). */
const SERVICE_NUMBER = /(?<!\d)1[89]00[\s.-]?\d{2}[\s.-]?\d{2}/

export function textGuard(rules: TextRules) {
  const read = accentReader(rules.spelling)
  const contact = bounded(rules.contact)
  const person = bounded(rules.person)
  const advert = bounded(rules.advert)
  const link = new RegExp(
    `https?:|www\\.|(?<![a-z0-9])[a-z0-9-]{2,}\\.(?:${alternation(rules.linkEndings)})(?![a-z0-9])`,
  )
  const map = alternation(rules.map)
  const wrong = alternation(rules.wrong)
  // "the map above is wrong", "wrong location": the two words within a few words of each other.
  const pinWrong = new RegExp(
    `(?<![a-z0-9])(?:(?:${map})(?:\\s+[a-z0-9]+){0,3}\\s+(?:${wrong})|(?:${wrong})(?:\\s+[a-z0-9]+){0,1}\\s+(?:${map}))(?![a-z0-9])`,
  )

  return {
    /** What of a person or a contact the text holds, or null. */
    contactIn(text: string): ContactKind | null {
      if (LONG_NUMBER.test(text) || SERVICE_NUMBER.test(text) || findVnPhones(text).length > 0) {
        return 'phone'
      }
      // An address or a handle; "Lotus @ East City" is a place.
      if (/@\S/.test(text)) return 'email'
      const folded = read(text)
      if (link.test(folded)) return 'link'
      if (has(person, folded)) return 'person'
      if (has(contact, folded)) return 'contact'
      return has(advert, folded) ? 'advert' : null
    },
    /** The text names somebody by title, or offers their lessons. */
    aboutPerson(text: string): boolean {
      const folded = read(text)
      return has(person, folded) || has(advert, folded)
    },
    /** The text says that the pin of the place is not where the place is. */
    saysPinIsWrong: (text: string): boolean => pinWrong.test(read(text)),
    /** A phone number, an e-mail address or a person's title inside a web address. */
    contactInUrl(url: string): boolean {
      let plain = url
      try {
        plain = decodeURIComponent(url)
      } catch {
        // Not percent-encoded text: read as written.
      }
      const path = plain.replace(/^https?:\/\//i, '')
      // A page's own number is longer than any phone number: only whole runs count.
      const runs = path.match(/\d[\d.-]*\d/g) ?? []
      return (
        path.includes('@') ||
        runs.some((r) => /^(?:84|0)\d{9,10}$/.test(r.replace(/\D/g, ''))) ||
        has(person, read(path.replace(/[^\p{L}\p{N}]+/gu, ' ')))
      )
    },
  }
}
export type TextGuard = ReturnType<typeof textGuard>
