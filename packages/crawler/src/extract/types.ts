import { z } from 'zod'
import type { Availability } from '../sources/types'

/*
 * What an extractor reads from a page: raw strings as the page writes them.
 * Deterministic normalizers (src/normalize) turn them into contract values,
 * and the contract's observation schemas validate the result. The model never
 * converts prices or phone numbers itself, so a wrong conversion is a bug we
 * can test, not a model mood.
 */
export const ExtractedVenue = z.object({
  name: z.string().describe('Venue name as written on the page'),
  address: z.string().nullable(),
  phones: z.array(z.string()).describe('Phone numbers exactly as written'),
  zalo: z.array(z.string()).describe('Zalo numbers or zalo.me links exactly as written'),
  website: z.string().nullable(),
  prices: z
    .array(
      z.object({
        text: z.string().describe('The price row verbatim'),
        pitch: z
          .string()
          .nullable()
          .describe('Pitch size words as written, e.g. the word for pitch and "7"'),
        days: z.string().nullable().describe('Day words as written, e.g. "T2-T6"'),
        time: z.string().nullable().describe('Time range as written, e.g. "17h-22h"'),
        amount: z.string().describe('Amount with its unit as written, e.g. "650k/h"'),
      }),
    )
    .describe('One entry per row of a price list or price board'),
  openingHours: z.string().nullable().describe('Opening hours as written'),
  pitchTypes: z.array(z.string()).describe('Pitch size mentions as written'),
  pitchCount: z.number().int().nullable(),
  surface: z.string().nullable(),
  lighting: z.boolean().nullable(),
  parking: z.boolean().nullable(),
  statusNotice: z
    .string()
    .nullable()
    .describe('Verbatim sentence announcing a closure, a break, a transfer or a sale, if any'),
  confidence: z.number().describe('0 to 1: how sure you are this is a real football venue'),
})
export type ExtractedVenue = z.infer<typeof ExtractedVenue>

export const ExtractedPage = z.object({
  isVenuePage: z.boolean().describe('True when the page is about one or more football pitches'),
  postDate: z
    .string()
    .nullable()
    .describe('Date the page or post says it was published, YYYY-MM-DD, or null'),
  venues: z.array(ExtractedVenue),
})
export type ExtractedPage = z.infer<typeof ExtractedPage>

/** What a page says about one sport at a venue, as written (ADR 0058). */
export type SportFacts = {
  /** The sport in the page's words; mapped to an id by detectSports(). */
  sport: string
  courts: number | null
  surface: string | null
  cover: string | null
  hours: string | null
  /** Football only. */
  pitchSizes: string[]
  /** `terms`: who the rate is for (walk-in, fixed schedule), when the page says so. */
  prices: (ExtractedVenue['prices'][number] & { terms?: string | null })[]
}

/**
 * What a deterministic reader can add that the model's schema does not ask for (prompt-v1 is
 * frozen): coordinates from JSON-LD or map links, and photo URLs a directory publishes.
 */
export type VenueExtras = {
  location?: { lat: number; lng: number } | null
  photos?: string[]
  /**
   * Facts per sport (prompt-v2, site parsers, rules-v3). Absent: the reader knows football
   * only, and the venue's own fields are about football pitches.
   */
  sports?: SportFacts[]
}

/** A page as the mapping step reads it: the model's shape, optionally with extras. */
export type ReadPage = Omit<ExtractedPage, 'venues'> & { venues: (ExtractedVenue & VenueExtras)[] }

export type ExtractImage = { key: string; mediaType: string; base64: string }

export type ExtractInput = {
  url: string | null
  /** Visible page text. */
  text: string
  /** Page title, for the rules extractor. */
  title: string | null
  /** Raw HTML, for the rules extractor (JSON-LD, headings, map links); not sent to a model. */
  html?: string
  /** Price-board images found on the page. */
  images: ExtractImage[]
}

export type ExtractResult = {
  page: ReadPage
  usage: { inputTokens: number; outputTokens: number }
  /** True when the page text was cut to the configured limit. */
  truncated: boolean
}

export interface Extractor {
  /** Recorded on every observation, e.g. "llm-haiku-5.5@prompt-v1". */
  readonly id: string
  availability(): Availability
  /** Upper bound of tokens one call may use, reserved against the run budget. */
  estimateTokens(input: ExtractInput): number
  extract(input: ExtractInput): Promise<ExtractResult>
}
