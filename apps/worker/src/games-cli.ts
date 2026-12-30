import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import {
  ExternalGame,
  VenueListResponse,
  VenueSlug,
  venueSport,
  type ExternalGameVenueMatch,
} from '@scm/contract'
import { externalGameLabel, matchGameVenue, type KnownVenue } from '@scm/core'
import {
  loadAreas,
  loadGameSources,
  runGameSource,
  userAgent,
  type Area,
  type FetchLike,
  type GameRun,
  type GameSource,
} from '@scm/crawler'
import { z } from 'zod'

/*
 * games --source <id> --dry-run: reads one site's public list of open games and prints the
 * cleaned facts (ADR 0074). It opens no database and there is no other mode: storing or showing
 * these games is a later decision of the owner.
 */

export const GAMES_HELP = `Usage: games --source <id> --dry-run [options]

  --source <id>         ${loadGameSources()
    .map((s) => s.id)
    .join(', ')} (config/game-sources.json)
  --dry-run             Required: print only. No database is opened, nothing is stored
  --previous <file>     Output of an earlier run: its games that have started or are gone from
                        the site are dropped, the others are kept with fresh facts
  --venues <where>      Our venues, to match games with: a JSON file ({"items": [...]} with slug,
                        name; district, province, sports if known) or the origin of our own API
                        (reads the public GET /venues)
  --max-requests <n>    Fewer requests than the source's limit

Exit codes: 0 done, 1 the run ended early (see stopReason), 2 usage error.
`

export type GamesCliDeps = {
  fetch?: FetchLike
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  sources?: GameSource[]
}

type Io = { out: (s: string) => void; err: (s: string) => void }

type ListedGame = ExternalGame & { label: string; venue: ExternalGameVenueMatch | null }

export type GamesReport = Omit<GameRun, 'games'> & {
  dryRun: true
  /** Whether the source is switched on in the config (a dry run reads it either way). */
  enabled: boolean
  fetchedAt: string
  counts: {
    games: number
    bySport: Record<string, number>
    byProvince: Record<string, number>
    /** Null when no venue list was given: not measured is not zero. */
    venues: { matched: number; ambiguous: number; none: number; known: number } | null
  }
  games: ListedGame[]
}

class UsageError extends Error {}

type PlacedVenue = KnownVenue & { province?: string | null }

const VenueFile = z.object({
  items: z.array(
    z.object({
      slug: VenueSlug,
      name: z.string(),
      district: z.string().nullable().default(null),
      province: z.string().nullable().default(null),
      sports: z.array(venueSport).default([]),
    }),
  ),
})

const PreviousFile = z.object({
  // Only the facts are read back; the label and the venue are worked out again.
  games: z.array(z.looseObject({}).transform(({ label: _l, venue: _v, ...facts }) => facts)),
})

const MAX_VENUE_PAGES = 100

/** Our venues in the provinces of the games, from the public list of our own API. */
async function venuesFromApi(
  origin: string,
  provinces: ReadonlySet<string>,
  areas: readonly Area[],
  fetch: FetchLike,
): Promise<PlacedVenue[]> {
  const out: PlacedVenue[] = []
  for (const area of areas) {
    if (area.kind === 'district' || !provinces.has(area.name)) continue
    let cursor: string | null = null
    for (let page = 0; page < MAX_VENUE_PAGES; page++) {
      const url = new URL('/venues', origin)
      const box = area.bbox
      for (const [k, v] of Object.entries({
        minLat: box.south,
        minLng: box.west,
        maxLat: box.north,
        maxLng: box.east,
        limit: 50,
        ...(cursor ? { cursor } : {}),
      })) {
        url.searchParams.set(k, String(v))
      }
      const res = await fetch(url.href, {
        headers: { 'user-agent': userAgent() },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new UsageError(`--venues: our API answered ${res.status}`)
      const body = VenueListResponse.parse(await res.json())
      for (const v of body.items) {
        out.push({
          slug: v.slug,
          name: v.name,
          district: v.district,
          sports: v.sports,
          province: area.name,
        })
      }
      cursor = body.nextCursor
      if (!cursor) break
      if (page === MAX_VENUE_PAGES - 1) throw new UsageError('--venues: too many pages')
    }
  }
  return out
}

async function jsonFile<T>(schema: z.ZodType<T>, path: string, option: string): Promise<T> {
  try {
    return schema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    throw new UsageError(`${option}: cannot read ${path} as the expected JSON`)
  }
}

const tally = (keys: string[]) => {
  const out: Record<string, number> = {}
  for (const k of keys) out[k] = (out[k] ?? 0) + 1
  return out
}

export async function gamesMain(argv: string[], io: Io, deps: GamesCliDeps = {}): Promise<number> {
  try {
    let args
    try {
      args = parseArgs({
        args: argv,
        options: {
          source: { type: 'string' },
          'dry-run': { type: 'boolean' },
          previous: { type: 'string' },
          venues: { type: 'string' },
          'max-requests': { type: 'string' },
          help: { type: 'boolean', short: 'h' },
        },
        strict: true,
      }).values
    } catch (e) {
      throw new UsageError((e as Error).message)
    }
    if (args.help) {
      io.out(GAMES_HELP)
      return 0
    }
    const source = (deps.sources ?? loadGameSources()).find((s) => s.id === args.source)
    if (!source) throw new UsageError('--source: not a game source')
    if (!args['dry-run']) throw new UsageError('only --dry-run exists: nothing stores these games')
    const max = args['max-requests'] === undefined ? undefined : Number(args['max-requests'])
    if (max !== undefined && (!Number.isInteger(max) || max < 1)) {
      throw new UsageError('--max-requests must be a positive integer')
    }
    let previous: ExternalGame[] = []
    if (args.previous !== undefined) {
      const file = await jsonFile(PreviousFile, args.previous, '--previous')
      const games = z.array(ExternalGame).safeParse(file.games)
      if (!games.success) throw new UsageError('--previous: not the output of this command')
      previous = games.data.filter((g) => g.source === source.id)
    }
    const fromFile =
      args.venues !== undefined && !/^https?:\/\//.test(args.venues)
        ? (await jsonFile(VenueFile, args.venues, '--venues')).items
        : null

    const fetch: FetchLike = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
    const now = deps.now ?? (() => new Date())
    const run = await runGameSource(source, {
      fetch,
      previous,
      maxRequests: max,
      now,
      sleep: deps.sleep,
    })

    const provinces = new Set(run.games.flatMap((g) => g.area.province ?? []))
    const venues: PlacedVenue[] | null =
      args.venues === undefined
        ? null
        : (fromFile ?? (await venuesFromApi(args.venues, provinces, loadAreas(), fetch)))
    const outcomes = { matched: 0, ambiguous: 0, none: 0 }
    const games = run.games.map((g): ListedGame => {
      let venue: ExternalGameVenueMatch | null = null
      if (venues) {
        // A venue of another province is never the one, whatever its name.
        const near = venues.filter(
          (v) => !v.province || !g.area.province || v.province === g.area.province,
        )
        const r = matchGameVenue(g, near)
        outcomes[r.outcome]++
        if (r.outcome === 'matched') venue = r.match
      }
      return { label: externalGameLabel(g), ...g, venue }
    })
    const report: GamesReport = {
      ...run,
      dryRun: true,
      enabled: source.enabled,
      fetchedAt: now().toISOString(),
      counts: {
        games: games.length,
        bySport: tally(games.map((g) => g.sport)),
        byProvince: tally(games.map((g) => g.area.province ?? 'unknown')),
        venues: venues && { ...outcomes, known: venues.length },
      },
      games,
    }
    io.out(`${JSON.stringify(report, null, 2)}\n`)
    return run.stopReason ? 1 : 0
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    io.err(`${e.message}\n\n${GAMES_HELP}`)
    return 2
  }
}
