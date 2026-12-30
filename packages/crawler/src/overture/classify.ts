import { createHash } from 'node:crypto'
import { z } from 'zod'
import { venueSport, type VenueSport } from '@scm/contract'
import overtureJson from '../../config/overture.json'
import vocabulary from '../../config/vocabulary.vi.json'
import { detectSports } from '../normalize/sport'
import { escapeRegExp, foldAligned } from '../text'

/*
 * Is an Overture place a sports venue, and for which sports (ADR 0073)? Pure. The words and
 * category ids are data (config/overture.json); this file only holds the order of the questions:
 *
 *   1. The name says it is something else (a shop, a builder, a federation): dropped.
 *   2. The name says a sport and a place to play it ("san" + sport, "arena"): a venue, whatever
 *      its category, because the categories of small places are often wrong. Only a shop or an
 *      eating place must start with it; later in the name it says what the place is next to.
 *   3. The name says a sport only: a venue when the category is a court, a field or a stadium.
 *      Football needs the word for a place as well (teams and classes carry the sport's name).
 *   4. The name says a place only: a venue when the category is one sport's court or field.
 *   5. Anything else is unsure, and unsure is not a venue.
 */

const Words = z.array(z.string().regex(/^[a-z0-9 ]+$/)).min(1)
const Groups = z.record(z.string().regex(/^[a-z_]+$/), Words)

export const OvertureConfig = z.object({
  minConfidence: z.number().min(0).max(1),
  country: z.string().length(2),
  licences: z.object({ allowed: z.array(z.string().min(1)).min(1) }),
  categories: z.object({
    sport: z.record(z.string(), venueSport),
    place: z.array(z.string()).min(1),
    facility: z.array(z.string()),
    trade: z.array(z.string()),
  }),
  names: z.object({
    spelling: z.record(z.string(), z.array(z.string()).min(1)),
    football: Words,
    place: Words,
    placeForAll: z.array(venueSport),
    placeCategoryWins: z.array(z.string()),
    drop: Groups,
    dropUnlessPlace: Groups,
  }),
})
export type OvertureConfig = z.infer<typeof OvertureConfig>

export const loadOvertureConfig = (json: unknown = overtureJson): OvertureConfig =>
  OvertureConfig.parse(json)

/**
 * Raise when this file, the sport vocabulary or the reader's decisions change what is kept or how
 * it is written: a cached release was read under the old rules.
 */
export const OVERTURE_RULES_VERSION = 2

/** Changes when the rules do: places read under other rules are read again. */
export const overtureRulesHash = (cfg: OvertureConfig): string =>
  createHash('sha256')
    .update(JSON.stringify([OVERTURE_RULES_VERSION, vocabulary.sports, cfg]))
    .digest('hex')
    .slice(0, 12)

export type KeepReason = 'name_place' | 'name_and_category' | 'category_and_place'
export type Verdict =
  | { venue: true; sports: VenueSport[]; reason: KeepReason }
  | { venue: false; reason: string; sportRelated: boolean }

/** A phone number inside a name ("Court X - 09xx.xxx.xxx") is contact data, not a name. */
const PHONE_IN_NAME = /(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g
const URL_IN_NAME = /\b(?:https?:\/\/|www\.)\S+/gi

export function cleanName(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(URL_IN_NAME, ' ')
    .replace(PHONE_IN_NAME, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*[-|:,/(]\s*)+$/, '')
    .replace(/^[\s\-|:,/)]+/, '')
    .trim()
}

const bounded = (words: readonly string[]) =>
  new RegExp(
    `(?<![a-z0-9])(?:${[...words]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join('|')})(?![a-z0-9])`,
    'g',
  )

const has = (re: RegExp, s: string) => {
  re.lastIndex = 0
  return re.test(s)
}

const NUMBERED_COURT = /(?<![a-z0-9])san \d+(?: nguoi)?(?![a-z0-9])/g

const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s)

export function overtureClassifier(cfg: OvertureConfig = loadOvertureConfig()) {
  const spelling = new Map(
    Object.entries(cfg.names.spelling).map(([k, v]) => [
      k,
      v.map((w) => w.normalize('NFC').toLowerCase()),
    ]),
  )
  const spelled = bounded([...spelling.keys()])
  const sportWords = bounded(Object.values(vocabulary.sports.words).flat())
  const place = bounded(cfg.names.place)
  const football = bounded(cfg.names.football)
  const groups = (g: Record<string, string[]>) =>
    Object.entries(g).map(([reason, words]) => ({ reason, re: bounded(words) }))
  const drop = groups(cfg.names.drop)
  const dropUnlessPlace = groups(cfg.names.dropUnlessPlace)

  /** The folded name, with words blanked out that only look right without their accents. */
  function read(name: string): string {
    const { chars, folded } = foldAligned(name.replace(/\s+/g, ' '))
    // Somebody who types no accents at all may mean any spelling; a name with accents means it.
    if (isAscii(name)) return folded
    return folded.replace(spelled, (m, at: number) => {
      const written = chars
        .slice(at, at + m.length)
        .join('')
        .toLowerCase()
      return spelling.get(m)?.includes(written) ? m : '#'.repeat(m.length)
    })
  }

  /** The first word is a place to play or a sport ("Court ...", "Tennis ..."). */
  const startsAsVenue = (text: string) =>
    [place, football, sportWords].some((re) => {
      re.lastIndex = 0
      return re.exec(text)?.index === 0
    })

  function sportsIn(text: string): VenueSport[] {
    // "Court 7" is football's 7-a-side only when the name is about no other sport.
    const others = detectSports(text.replace(NUMBERED_COURT, '#'))
    const named = others.some((s) => s !== 'football') ? others : detectSports(text)
    if (has(football, text) && !named.includes('football')) named.push('football')
    return named
  }

  return function classify(name: string, hierarchy: readonly string[]): Verdict {
    const text = read(cleanName(name))
    const named = sportsIn(text)
    const primary = hierarchy.at(-1)
    const byCategory = primary ? cfg.categories.sport[primary] : undefined
    const sportRelated = named.length > 0 || byCategory !== undefined
    const no = (reason: string): Verdict => ({ venue: false, reason, sportRelated })
    if (!sportRelated) return no('not_sport')

    // The sport's own words are no evidence against it (a racket in the name of tennis).
    const rest = text.replace(sportWords, '#')
    const other = drop.find((g) => has(g.re, rest))
    if (other) return no(other.reason)
    const isPlace = has(place, text)
    const weak = dropUnlessPlace.find((g) => has(g.re, rest))
    if (weak && cfg.categories.trade.some((c) => hierarchy.includes(c))) return no(weak.reason)
    if (named.length && isPlace) {
      // A shop or an eating place says where it is ("Phone shop - <pitch>", "<dish> <pitch>").
      const trade = cfg.categories.trade.some((c) => hierarchy.includes(c))
      if (trade && !startsAsVenue(text)) return no('unsure')
      return { venue: true, sports: named, reason: 'name_place' }
    }

    if (named.length) {
      const courts = named.filter((s) => !cfg.names.placeForAll.includes(s))
      const inPlace =
        cfg.categories.place.some((c) => hierarchy.includes(c)) ||
        cfg.categories.facility.includes(primary ?? '')
      if (weak && !(inPlace && cfg.names.placeCategoryWins.includes(weak.reason))) {
        return no(weak.reason)
      }
      if (inPlace && courts.length) {
        return { venue: true, sports: named, reason: 'name_and_category' }
      }
      return no('unsure')
    }
    if (weak && !isPlace) return no(weak.reason)
    return isPlace
      ? { venue: true, sports: [byCategory!], reason: 'category_and_place' }
      : no('unsure')
  }
}
export type OvertureClassifier = ReturnType<typeof overtureClassifier>
