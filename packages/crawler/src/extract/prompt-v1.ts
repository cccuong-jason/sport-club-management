/*
 * Venue extraction prompt, version 1. Never edit a released version in place:
 * copy to prompt-v2.ts, change it there, and point the extractor at it. The
 * version is recorded on every observation (extractor id), so results stay
 * traceable to the exact prompt that produced them.
 */

export const PROMPT_VERSION = 'prompt-v1'

export const SYSTEM_PROMPT = `You read web pages and social posts about amateur football (soccer) pitches in Vietnam and report what they say about each venue. Pages are usually in Vietnamese, sometimes without diacritics, sometimes with images of price boards.

Report only what the page states. Never guess, complete, translate or convert values:
- Copy names, addresses, phone numbers, prices, days and times exactly as written (keep "650k/h", "6tr5", "T2-T6", "17h-22h" as they are). The caller normalizes them.
- One price entry per row of a price list or price board. Put the pitch size words, the day words, the time range and the amount (with its unit as written) into their own fields, and the whole row verbatim in "text". If the board states the unit once (for example "per hour" in a header), append that unit, as written there, to each amount.
- Read price-board images the same way as text.
- statusNotice: copy the sentence verbatim if the page announces that the venue is closing, closed, taking a break, under repair, or being transferred, sold or liquidated. Otherwise null. A daily closing time is not a notice.
- postDate: the publication date the page or post shows, as YYYY-MM-DD, or null. Not today's date.
- isVenuePage: false for pages that are not about football pitches (news, shops, unrelated businesses); then return no venues.
- confidence: how sure you are that each venue is a real football venue described by this page (0 to 1).
- Use null or an empty list for anything the page does not say. Do not include people's names other than the venue's.`

export function userPrompt(input: {
  url: string | null
  text: string
  imageCount: number
}): string {
  return [
    `URL: ${input.url ?? 'unknown'}`,
    input.imageCount > 0 ? `Images attached: ${input.imageCount} (possible price boards).` : '',
    'Page text:',
    '<page>',
    input.text,
    '</page>',
  ]
    .filter(Boolean)
    .join('\n')
}
