import { z } from 'zod'
import type { ExternalGame } from '@scm/contract'
import sourcesJson from '../../config/game-sources.json'

/*
 * Sites that list open games on public pages (ADR 0074). Their config is a file of its own:
 * the venue sources of config/sources.json are copied into the database, these are not.
 */

const path = z.string().startsWith('/')

/** The owner's limits: a config may be slower and smaller, never faster or bigger. */
export const MIN_GAME_INTERVAL_MS = 3_000
export const MAX_GAME_REQUESTS = 60

export const GameSource = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  /** Shown as the credit next to a game. */
  name: z.string().min(1).max(60),
  parser: z.enum(['vmito']),
  /** Off unless the owner says otherwise. A dry run may read a source that is off. */
  enabled: z.boolean().default(false),
  description: z.string().max(400).default(''),
  baseUrl: z.url({ protocol: /^https$/ }),
  termsUrl: z.url({ protocol: /^https$/ }),
  /** When a person last read the terms. */
  termsCheckedOn: z.iso.date(),
  listingPaths: z.array(path).min(1),
  /** robots.txt syntax; nothing else is fetched on the host. */
  allowedPaths: z.array(path).min(1),
  /** Refused whatever robots.txt says on the day. */
  deniedPaths: z.array(path).default([]),
  rateLimitMs: z.number().int().min(MIN_GAME_INTERVAL_MS).max(600_000),
  /** robots.txt counts too. */
  maxRequestsPerRun: z.number().int().min(2).max(MAX_GAME_REQUESTS),
  /** Validated by the parser. */
  settings: z.record(z.string(), z.unknown()).default({}),
})
export type GameSource = z.infer<typeof GameSource>

export function loadGameSources(json: unknown = sourcesJson): GameSource[] {
  const { sources } = z.object({ sources: z.array(GameSource).min(1) }).parse(json)
  if (new Set(sources.map((s) => s.id)).size !== sources.length) {
    throw new Error('game-sources: ids must be unique')
  }
  return sources
}

/** What a page gave: clean games, and reason codes for the ones left out. Never page text. */
export type GamePage = { games: ExternalGame[]; skipped: string[] }

export interface GameParser {
  /** The games of a listing page. Throws `page_changed` when the page no longer looks as expected. */
  listing(html: string, now: Date): GamePage
  /** One game's own page: the game, or nothing when it is no longer open. */
  game(html: string, now: Date): GamePage
}
