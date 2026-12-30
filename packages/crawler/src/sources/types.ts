import type { VenueCandidate } from '@scm/contract'
import type { Area, Cell, WorkUnit } from '../area'
import type { Http } from '../http'
import type { CrawlSourceKind, SnapshotMeta } from '../store'

/** Something fetched, before it is stored. */
export type RawDocument = {
  source: CrawlSourceKind
  sourceRef: string
  url: string | null
  kind:
    | 'osm-overpass'
    | 'osm-extract'
    | 'overture-places'
    | 'places-details'
    | 'html'
    | 'image'
    | 'social-posts'
    | 'social-raw'
    | 'exa-result'
  contentType: string
  bytes: Uint8Array
  httpStatus: number | null
  fetchedAt: string
  publishedAt: string | null
  /** Documents fetched together with this one (price-board images of a page). */
  related?: RawDocument[]
  /** Validators for the next conditional request (ETag / Last-Modified). */
  validators?: { etag: string | null; lastModified: string | null }
}

/** A stored document with its bytes, as extract() reads it back. */
export type StoredDocument = {
  meta: SnapshotMeta
  bytes: Uint8Array
  related: { meta: SnapshotMeta; bytes: Uint8Array }[]
}

/**
 * Something to fetch later, possibly by another source (a website found on Places, a page a
 * search engine found). `source` is a registry source id. A ref with an http(s) `url` goes
 * through the frontier (de-duplicated by canonical URL); others are fetched directly.
 */
export type FetchRef = { source: string; ref: string; url?: string; priority?: number }

export type DiscoverResult = {
  /** Things to fetch one by one. */
  refs: FetchRef[]
  /** Documents the discovery call already returned in full (Overpass). */
  documents: RawDocument[]
  /** Reason codes for results that were dropped during discovery (irrelevant, blocked). */
  skipped?: string[]
  /** Counters about the discovery itself (index pages read...), added to the run's reasons. */
  stats?: Record<string, number>
}

export type MapResult = {
  candidates: VenueCandidate[]
  followUps: FetchRef[]
  /** Reason codes for items that produced no candidate (unnamed, invalid...). */
  skipped: string[]
}

export type Availability = { enabled: true } | { enabled: false; code: string }

export type DiscoverContext = {
  http: Http
  area: Area
  /** The province of a district area (its names are search and matching input). */
  province?: Area | null
  /** Set for cell-granular sources. */
  cell: Cell | null
  /** The unit of work (grid cell or locality); null for area-granular sources. */
  unit?: WorkUnit | null
  keywords: string[]
  now: () => Date
  /** The run this discovery belongs to (state that sources keep per run). */
  runId?: string
  /** A dry run: a source with its own state (the extract ledger) must not write it. */
  dryRun?: boolean
  /** Where an interrupted discovery of this unit stopped (from crawl_cells), or null. */
  cursor?: unknown
  /**
   * Saves progress: hands over refs found so far and the cursor to resume from. A retried
   * job starts from the last checkpoint instead of from scratch. `pages` are web pages whose
   * text came with the search result (Exa): each goes through the frontier as its URL and is
   * stored before the cursor moves, so nothing paid for is lost.
   */
  checkpoint?(cursor: unknown, found: FetchRef[], pages?: RawDocument[]): Promise<void>
}

export type PlannedCall = { query: string; costMicros: number }

export type FetchContext = {
  http: Http
  now: () => Date
  /** Validators from the last fetch of this URL, for a conditional request. */
  conditional?: { etag: string | null; lastModified: string | null }
}

export interface SourceAdapter {
  /** Registry id; absent for the built-in sources, whose id is their kind. */
  readonly id?: string
  /** Source kind written on candidates and runs. */
  readonly kind: CrawlSourceKind
  /** 'area': one discover call per area; 'cell': one per grid cell; 'locality': one per place name. */
  readonly granularity: 'area' | 'cell' | 'locality'
  /** Grid cell size for 'cell' sources (else the area's). */
  readonly cellSizeKm?: number | null
  /** Rough number of requests one unit's discovery makes (spreads jobs over the host's rate). */
  readonly requestsPerUnit?: number
  /** The registry row's trust (ADR 0048); absent: trusted. */
  readonly trust?: 'trusted' | 'probation'
  /** Every discovery request costs money: no dry runs (plan() shows what one would ask). */
  readonly paid?: boolean
  /** Areas a CLI run covers when none is named. */
  readonly defaultAreas?: readonly string[]
  availability(): Availability
  /** The requests one unit's discovery would make, without making them. */
  plan?(ctx: Pick<DiscoverContext, 'area' | 'province' | 'unit'>): PlannedCall[]
  discover(ctx: DiscoverContext): Promise<DiscoverResult>
  fetch(ref: FetchRef, ctx: FetchContext): Promise<RawDocument>
  /**
   * Deterministic mapping for the document kinds this source produces.
   * Returns null for documents that need the LLM extractor (web pages).
   */
  map(doc: StoredDocument): MapResult | null
  /**
   * Pages to fetch fresh after a document was read (an archived page that held a venue: its
   * live URL goes to the frontier). Called with the extraction result, gates not applied.
   */
  followUpsAfterExtract?(doc: StoredDocument, mapped: MapResult): FetchRef[]
}
