import { findVnPhones } from '../normalize/phone'
import { detectPitchTypes } from '../normalize/pitch'
import { parsePriceLine } from '../normalize/price'
import type { Extractor } from './types'

/*
 * Fallback extractor without a model: the page title as the name, phone
 * numbers, price rows the normalizers can read on their own, pitch sizes.
 * Low confidence by design. Used when no Anthropic key is configured, so the
 * web_page source still yields something (and signals still run).
 */

export const RULES_EXTRACTOR = 'rules-v1'

/** "Name | Site", "Name - Site" or "Name <en dash> Site" in a page title. */
const TITLE_SEPARATOR = new RegExp(`\\s[|\\-${String.fromCodePoint(0x2013)}]\\s`)

export function rulesExtractor(): Extractor {
  return {
    id: RULES_EXTRACTOR,
    availability: () => ({ enabled: true }),
    estimateTokens: () => 0,
    async extract(input) {
      const name = input.title?.split(TITLE_SEPARATOR)[0]?.trim() ?? ''
      const lines = input.text.split('\n')
      const prices = lines
        .map((line) => ({ line, parsed: parsePriceLine(line) }))
        .filter((p) => p.parsed && !p.parsed.amount.implicitThousands && p.parsed.amount.unit)
        .slice(0, 50)
        .map((p) => ({ text: p.line, pitch: null, days: null, time: null, amount: p.line }))
      const venues = name
        ? [
            {
              name,
              address: null,
              phones: findVnPhones(input.text),
              zalo: [],
              website: input.url,
              prices,
              openingHours: null,
              pitchTypes: detectPitchTypes(input.text),
              pitchCount: null,
              surface: null,
              lighting: null,
              parking: null,
              statusNotice: null,
              confidence: 0.3,
            },
          ]
        : []
      return {
        page: { isVenuePage: venues.length > 0, postDate: null, venues },
        usage: { inputTokens: 0, outputTokens: 0 },
        truncated: false,
      }
    },
  }
}
