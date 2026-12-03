import { BRAND } from '@scm/contract'
import keywords from '../config/keywords.vi.json'
import type { PipelineLimits } from './pipeline'
import type { CrawlSourceKind } from './store'

/** Product token in the User-Agent and for robots.txt groups. No personal data. */
export const CRAWLER_AGENT = `${BRAND.slug}-crawler`
export const CRAWLER_VERSION = '0.1'

/** Generic User-Agent; an optional project URL lets site owners reach us without naming anyone. */
export function userAgent(contactUrl?: string): string {
  return `${CRAWLER_AGENT}/${CRAWLER_VERSION}${contactUrl ? ` (+${contactUrl})` : ''}`
}

/** Cost guard and pacing defaults; the worker overrides them from the environment. */
export const DEFAULT_LIMITS: PipelineLimits = {
  maxPagesPerRun: 500,
  maxLlmTokensPerRun: 300_000,
  runDeadlineMinutes: 180,
  finalizeEverySeconds: 30,
  maxImagesForLlm: 3,
}

/** Minimum spacing per host (ms). Overpass is a shared free service: be slow. */
export const DEFAULT_HOST_INTERVALS_MS: Record<string, number> = {
  default: 2_000,
  'overpass-api.de': 10_000,
  'places.googleapis.com': 150,
}

export const SEARCH_KEYWORDS: Partial<Record<CrawlSourceKind, string[]>> = keywords.search
