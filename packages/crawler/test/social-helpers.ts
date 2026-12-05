import type { SocialPlatform } from '@scm/contract'
import {
  createBrowserFetcher,
  DEFAULT_PACING,
  fakeBrowserDriver,
  memoryHostLimiter,
  memorySocialState,
  parseSocialTargets,
  type Area,
  type BrowserDriver,
  type FakePage,
  type PacingConfig,
  type RawDocument,
  type StoredDocument,
} from '../src'
import { fixture } from './helpers'

/** 10:00 in Asia/Ho_Chi_Minh on 5 Dec 2026. */
export const T0 = new Date('2026-12-05T03:00:00Z')

export const AREAS = [{ id: 'hcmc' }, { id: 'hcmc-district-7' }] as unknown as Area[]

export const TARGETS = parseSocialTargets(
  {
    targets: [
      { id: 'thanh-dat', kind: 'fb_page', ref: 'thanhdat.pitch', areaId: 'hcmc-district-7' },
      { id: 'saigon-rentals', kind: 'fb_group', ref: '1234567890', areaId: 'hcmc' },
      { id: 'phu-my', kind: 'tiktok_profile', ref: '@sanbongphumy', areaId: 'hcmc-district-7' },
      { id: 'tt-search', kind: 'tiktok_search', ref: 'san bong quan 7', areaId: 'hcmc' },
    ],
  },
  AREAS,
)

export const PAGES: Record<string, string> = {
  'https://www.facebook.com/thanhdat.pitch/about': 'fb-page-about.html',
  'https://www.facebook.com/thanhdat.pitch': 'fb-page-posts.html',
  'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL': 'fb-group-feed.html',
  'https://www.tiktok.com/@sanbongphumy': 'tiktok-profile.html',
  'https://www.tiktok.com/search?q=san%20bong%20quan%207': 'tiktok-search.html',
}

/** A fake browser serving the fixtures, with per-URL overrides. */
export function fixtureBrowser(over: Record<string, FakePage> = {}) {
  return fakeBrowserDriver((url) => {
    if (over[url]) return over[url]
    const name = PAGES[url]
    return name ? { html: fixture(`social/${name}`) } : undefined
  })
}

/** Pacing without waits that allows every hour. */
export function openPacing(platform: SocialPlatform, over: Partial<PacingConfig> = {}) {
  return {
    ...DEFAULT_PACING[platform],
    activeHours: { start: '00:00', end: '00:00' },
    ...over,
  }
}

export function testFetcher(
  platform: SocialPlatform,
  driver: BrowserDriver,
  opts: {
    state?: ReturnType<typeof memorySocialState>
    pacing?: Partial<PacingConfig>
    killSwitch?: () => boolean
    now?: () => Date
  } = {},
) {
  const state = opts.state ?? memorySocialState()
  const sleeps: number[] = []
  const now = opts.now ?? (() => T0)
  const fetcher = createBrowserFetcher({
    platform,
    driver,
    state,
    limiter: memoryHostLimiter(() => now().getTime()),
    pacing: openPacing(platform, opts.pacing),
    killSwitch: opts.killSwitch ?? (() => false),
    now,
    random: () => 0.5,
    sleep: async (ms) => void sleeps.push(ms),
  })
  return { fetcher, state, sleeps }
}

/** A fetched document as extract() would read it back. */
export function storedOf(doc: RawDocument, key = 'crawl/test/doc.json'): StoredDocument {
  return {
    meta: {
      key,
      runId: null,
      source: doc.source,
      sourceRef: doc.sourceRef,
      url: doc.url,
      kind: doc.kind,
      contentType: doc.contentType,
      byteSize: doc.bytes.byteLength,
      sha256: '',
      httpStatus: doc.httpStatus,
      fetchedAt: doc.fetchedAt,
      publishedAt: doc.publishedAt,
      related: [],
    },
    bytes: doc.bytes,
    related: [],
  }
}

export const byField = (c: { observations: { field: string; value: unknown }[] }, f: string) =>
  c.observations.filter((o) => o.field === f).map((o) => o.value)
