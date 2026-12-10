/*
 * SEO data layer for venue and area pages (ADR 0043): slugs and their history, page
 * payloads, indexing policy, JSON-LD, sitemaps and on-demand revalidation.
 */
export * from './domain'
export * from './revalidator'
export { claimSlug, resolveVenueSlug, syncVenueSlug, SlugExhaustedError } from './repository/slugs'
export type { SlugResolution, SlugSync } from './repository/slugs'
export { syncVenuePage, onVenueMerged } from './repository/pages'
export type { VenuePageSync, VenuePageSyncInput } from './repository/pages'
export { getAreaPage, getVenuePage } from './repository/read'
export type { AreaPageOptions, PageOptions, VenuePageResult } from './repository/read'
export { refreshSeoPages, rebuildAreas, SEO_REFRESH_ACTOR } from './repository/refresh'
export type { SeoRefreshOptions, SeoRefreshResult } from './repository/refresh'
export {
  renderSitemapFileXml,
  renderSitemapIndexXml,
  sitemapParts,
  sitemapUrls,
} from './repository/sitemap'
export type { SitemapOptions } from './repository/sitemap'
export { dispatchSeoRevalidation, SEO_CONSUMER, SEO_MAX_ATTEMPTS } from './repository/revalidate'
export type { SeoRevalidateOptions, SeoRevalidateResult } from './repository/revalidate'
export { SEO_TABLES } from '../db/seo-schema'
export { getSeoIndexingReport } from './repository/report'
export type { SeoIndexingReport, SeoProvinceCounts } from './repository/report'
