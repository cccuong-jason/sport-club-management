import { z } from 'zod'
import { District, Id, MoneyVnd } from './common'
import { DISCOVERY_LIMITS } from './discovery'
import { ProvinceId } from './player-card'
import { venueSport } from './venue-ingest'
import { VenueSlug } from './venues'

/*
 * Open games listed publicly on other sites (ADR 0074). Facts of the game only. The objects are
 * strict on purpose: a title, a host, a player, a phone number, an avatar or any free text has
 * no field here, so it cannot be carried along by accident.
 */

const instant = z.iso.datetime({ offset: true })

/** Where a game is, as far as its source says; names are data, may be Vietnamese. */
export const ExternalGameArea = z.strictObject({
  /** Current ward or commune (since July 2025). */
  ward: District.nullable(),
  /** Former district, still what players say. */
  district: District.nullable(),
  /** Province or city. */
  province: District.nullable(),
})
export type ExternalGameArea = z.infer<typeof ExternalGameArea>

const externalGameFields = {
  /** Id of the source in the crawler's config. */
  source: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  sourceName: z.string().min(1).max(60),
  /** The game's own page there, and its identity. Never a URL made from the title. */
  sourceUrl: z.url({ protocol: /^https$/ }).max(300),
  sport: venueSport,
  /** With the offset of Asia/Ho_Chi_Minh. */
  startsAt: instant,
  endsAt: instant,
  /** The venue's name in the source's directory; null when the host typed a place instead. */
  venueName: z.string().min(1).max(120).nullable(),
  area: ExternalGameArea,
  /** The source's own words for the level, from its fixed list. */
  level: z.string().min(1).max(60).nullable(),
  /** What one player pays; min and max differ when a source has two prices. */
  price: z
    .strictObject({ minVnd: MoneyVnd, maxVnd: MoneyVnd })
    .refine((p) => p.minVnd <= p.maxVnd, 'minVnd > maxVnd')
    .nullable(),
  freePlaces: z.number().int().min(0).max(1000).nullable(),
}

const endsAfterStart = (g: { startsAt: string; endsAt: string }) =>
  Date.parse(g.startsAt) < Date.parse(g.endsAt)
const endsAfterStartIssue = { message: 'A game ends after it starts', path: ['endsAt'] }

export const ExternalGame = z
  .strictObject(externalGameFields)
  .refine(endsAfterStart, endsAfterStartIssue)
export type ExternalGame = z.infer<typeof ExternalGame>

/** Which of our venues a game is at, and how sure we are. */
export const ExternalGameVenueMatch = z.strictObject({
  slug: VenueSlug,
  confidence: z.number().min(0).max(1),
})
export type ExternalGameVenueMatch = z.infer<typeof ExternalGameVenueMatch>

/**
 * A game as our API shows it. It lives on its source's site: nobody joins it here, and its `id`
 * is not the id of a game of ours.
 */
export const ExternalGameView = z
  .strictObject({
    id: Id,
    ...externalGameFields,
    /** Our venue, only when the match is sure; else null. */
    venueSlug: VenueSlug.nullable(),
    /** When the source last said that the game is open. */
    readAt: instant,
  })
  .refine(endsAfterStart, endsAfterStartIssue)
export type ExternalGameView = z.infer<typeof ExternalGameView>

export const ExternalGameQuery = z.object({
  sport: venueSport.optional(),
  /** Current province; a game whose province we do not know is in none. */
  province: ProvinceId.optional(),
  /** Start time, from (included, default now) and to (excluded, default no end). */
  from: instant.optional(),
  to: instant.optional(),
  cursor: z.string().max(800).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(DISCOVERY_LIMITS.pageMax)
    .default(DISCOVERY_LIMITS.pageDefault),
})
export type ExternalGameQuery = z.input<typeof ExternalGameQuery>

export const ExternalGameList = z.strictObject({
  /** Soonest first. Empty while reading other sites is switched off. */
  items: z.array(ExternalGameView),
  nextCursor: z.string().nullable(),
})
export type ExternalGameList = z.infer<typeof ExternalGameList>
