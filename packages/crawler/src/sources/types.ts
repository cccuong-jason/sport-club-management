import type { VenueCandidate } from '@scm/contract'
import type { Area, Cell } from '../area'
import type { Http } from '../http'
import type { CrawlSourceKind, SnapshotMeta } from '../store'

/** Something fetched, before it is stored. */
export type RawDocument = {
  source: CrawlSourceKind
  sourceRef: string
  url: string | null
  kind: 'osm-overpass' | 'places-details' | 'html' | 'image' | 'social-posts' | 'social-raw'
  contentType: string
  bytes: Uint8Array
  httpStatus: number | null
  fetchedAt: string
  publishedAt: string | null
  /** Documents fetched together with this one (price-board images of a page). */
  related?: RawDocument[]
}

/** A stored document with its bytes, as extract() reads it back. */
export type StoredDocument = {
  meta: SnapshotMeta
  bytes: Uint8Array
  related: { meta: SnapshotMeta; bytes: Uint8Array }[]
}

/** Something to fetch later, possibly from another source (a website found on Places). */
export type FetchRef = { source: CrawlSourceKind; ref: string; url?: string }

export type DiscoverResult = {
  /** Things to fetch one by one. */
  refs: FetchRef[]
  /** Documents the discovery call already returned in full (Overpass). */
  documents: RawDocument[]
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
  /** Set for cell-granular sources. */
  cell: Cell | null
  keywords: string[]
  now: () => Date
}

export type FetchContext = { http: Http; now: () => Date }

export interface SourceAdapter {
  readonly kind: CrawlSourceKind
  /** 'area': one discover call per area; 'cell': one per grid cell. */
  readonly granularity: 'area' | 'cell'
  availability(): Availability
  discover(ctx: DiscoverContext): Promise<DiscoverResult>
  fetch(ref: FetchRef, ctx: FetchContext): Promise<RawDocument>
  /**
   * Deterministic mapping for the document kinds this source produces.
   * Returns null for documents that need the LLM extractor (web pages).
   */
  map(doc: StoredDocument): MapResult | null
}
