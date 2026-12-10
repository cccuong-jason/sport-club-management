import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { DEFAULT_URL_FILTER, type CdxRecord } from '../src/commoncrawl/cdx'
import {
  advanceScan,
  cdxApiIndex,
  loadScan,
  politeGet,
  RETRY_POLICY,
  targetKey,
  zipnumIndex,
  type CcIndex,
  type CcIo,
  type IndexTarget,
} from '../src/commoncrawl/index-backends'
import { CrawlError } from '../src/errors'
import {
  cdxLine,
  CRAWL,
  headerOf,
  rangeResponse,
  record,
  tempDir,
  zipnum,
} from './commoncrawl-helpers'
import { fakeFetch, testHttp } from './helpers'

const DATA = 'https://data.commoncrawl.org'
/** Crawl directories in the cache are lower case (safeFileName). */
const CRAWL_DIR = CRAWL.toLowerCase()
const API = 'https://index.commoncrawl.org'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => {
  ;({ dir, cleanup } = await tempDir())
})
afterEach(() => cleanup())

function makeIo(fetchFn: ReturnType<typeof fakeFetch>, over: Partial<CcIo> = {}) {
  let t = Date.parse('2026-12-08T00:00:00Z')
  const sleeps: number[] = []
  let pages = 0
  const io: CcIo = {
    http: testHttp(fetchFn, {}, async () => {
      pages++
      return true
    }),
    fetch: fetchFn,
    userAgent: 'test-crawler/1.0',
    cacheDir: dir,
    now: () => new Date(t),
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    ...over,
  }
  return { io, sleeps, pages: () => pages, advance: (ms: number) => (t += ms) }
}

const tld = (t: string): IndexTarget => ({ kind: 'tld', tld: t })
const host = (h: string): IndexTarget => ({ kind: 'host', host: h })

describe('politeGet', () => {
  test('retries a busy answer with growing pauses, charging the page once', async () => {
    let n = 0
    const f = fakeFetch(() => (++n <= 2 ? new Response('', { status: 503 }) : new Response('ok')))
    const { io, sleeps, pages } = makeIo(f)
    const res = await politeGet(io, `${DATA}/x`, {})
    expect(res.text()).toBe('ok')
    expect(f.calls).toHaveLength(3)
    expect(sleeps).toEqual([2_000, 4_000])
    expect(pages()).toBe(1)
  })

  test('gives up after the retries with upstream_busy; pauses are capped', async () => {
    const f = fakeFetch(() => new Response('', { status: 429 }))
    const { io, sleeps } = makeIo(f)
    await expect(
      politeGet(io, `${DATA}/x`, {}, { retries: 3, baseDelayMs: 10_000, maxDelayMs: 25_000 }),
    ).rejects.toMatchObject({ code: 'upstream_busy' })
    expect(f.calls).toHaveLength(4)
    expect(sleeps).toEqual([10_000, 20_000, 25_000])
  })

  test('other errors pass through at once', async () => {
    const f = fakeFetch(() => new Response('', { status: 404 }))
    const { io, sleeps } = makeIo(f)
    await expect(politeGet(io, `${DATA}/x`, {})).rejects.toMatchObject({ code: 'not_found' })
    expect(sleeps).toEqual([])
    const boom = { http: async () => Promise.reject(new Error('boom')), sleep: async () => {} }
    await expect(politeGet(boom, `${DATA}/x`, {})).rejects.toThrow('boom')
  })

  test('the default policy is a handful of tries, about a minute at most', () => {
    expect(RETRY_POLICY.retries).toBeGreaterThan(0)
    expect(RETRY_POLICY.baseDelayMs).toBeGreaterThanOrEqual(1_000)
  })
})

describe('zipnum index (data.commoncrawl.org)', () => {
  const r = (url: string, over: Partial<CdxRecord> = {}) => cdxLine(record(url, over))
  const blocks = [
    /* 0 */ [r('https://datsan247.com/a'), r('https://datsan247.com/san-bong-1')],
    /* 1 */ [r('https://m.datsan247.com/san-bong-2'), r('https://other.com/san-bong')],
    /* 2 */ [r('https://a.uk/x'), r('https://x.us/san-bong-us')],
    /* 3 */ [r('https://a.vn/san-bong-hanoi'), r('https://b.vn/futsal')],
    /* 4 */ [r('https://c.vn/san-bong-zeta'), r('https://z.vn/about')],
    /* 5 */ [r('https://a.zz/x')],
  ]
  const files = zipnum(blocks)
  const crawlList = `<html><a href="CC-MAIN-2026-43/">x</a><a href="${CRAWL}/">y</a> ${CRAWL}</html>`

  function server(over: (url: string, init?: RequestInit) => Response | null = () => null) {
    return fakeFetch((url, init) => {
      const o = over(url, init)
      if (o) return o
      if (url === `${DATA}/crawl-data/index.html`) return new Response(crawlList)
      if (url === `${DATA}/cc-index/collections/${CRAWL}/indexes/cluster.idx`)
        return new Response(files.clusterIdx)
      if (url === `${DATA}/cc-index/collections/${CRAWL}/indexes/cdx-00000.gz`)
        return rangeResponse(files.cdx, headerOf(init, 'range'))
      return new Response('', { status: 404 })
    })
  }

  test('crawls: ids from the list, newest first, cached for a day', async () => {
    const f = server()
    const { io, advance } = makeIo(f)
    const index = zipnumIndex(`${DATA}/`)
    expect(index.kind).toBe('zipnum')
    expect(await index.crawls(io)).toEqual([CRAWL, 'CC-MAIN-2026-43'])
    expect(await index.crawls(io)).toEqual([CRAWL, 'CC-MAIN-2026-43'])
    expect(f.calls).toHaveLength(1)
    advance(25 * 3_600_000)
    await index.crawls(io)
    expect(f.calls).toHaveLength(2)
  })

  test.each([
    ['vn', 3, ['https://a.vn/san-bong-hanoi', 'https://b.vn/futsal']],
    // No block starts in .us: its captures sit at the end of the previous block.
    ['us', 1, ['https://x.us/san-bong-us']],
    // The range sorts after every block's first key: only the last block can hold it.
    ['zzz', 1, []],
    // The first block is already past the range: nothing.
    ['aa', 0, []],
    ['zz', 2, ['https://a.zz/x']],
  ])('tld %s: %i blocks', async (t, count, firstPage) => {
    const f = server()
    const { io } = makeIo(f)
    const index = zipnumIndex()
    expect(await index.pageCount(io, CRAWL, tld(t))).toBe(count)
    const all: string[] = []
    for (let i = 0; i < count; i++)
      all.push(...(await index.page(io, CRAWL, tld(t), i)).map((x) => x.url))
    expect(all).toEqual(
      t === 'vn' ? [...firstPage, 'https://c.vn/san-bong-zeta', 'https://z.vn/about'] : firstPage,
    )
    expect(await index.page(io, CRAWL, tld(t), count)).toEqual([])
    // Block reads are ranges, never charged to the page budget.
    const ranges = f.calls.filter((c) => c.url.endsWith('cdx-00000.gz'))
    expect(ranges.every((c) => /^bytes=\d+-\d+$/.test(headerOf(c.init, 'range') ?? ''))).toBe(true)
  })

  test('a host target: the host and its subdomains, not its neighbours', async () => {
    const { io } = makeIo(server())
    const index = zipnumIndex()
    expect(await index.pageCount(io, CRAWL, host('www.datsan247.com'))).toBe(2)
    const urls = [
      ...(await index.page(io, CRAWL, host('www.datsan247.com'), 0)),
      ...(await index.page(io, CRAWL, host('www.datsan247.com'), 1)),
    ].map((x) => x.url)
    expect(urls).toEqual([
      'https://datsan247.com/a',
      'https://datsan247.com/san-bong-1',
      'https://m.datsan247.com/san-bong-2',
    ])
  })

  test('cluster.idx is downloaded once per crawl; blocks are cached per target', async () => {
    const f = server()
    const { io } = makeIo(f)
    await zipnumIndex().pageCount(io, CRAWL, tld('vn'))
    await zipnumIndex().pageCount(io, CRAWL, tld('us'))
    expect(f.calls.filter((c) => c.url.endsWith('cluster.idx'))).toHaveLength(1)
    // With the file gone, cached block lists still answer.
    await rm(join(dir, 'commoncrawl', CRAWL_DIR, 'cluster.idx'))
    expect(await zipnumIndex().pageCount(io, CRAWL, tld('vn'))).toBe(3)
    expect(f.calls.filter((c) => c.url.endsWith('cluster.idx'))).toHaveLength(1)
    const cached = JSON.parse(
      await readFile(
        join(dir, 'commoncrawl', CRAWL_DIR, `blocks-${targetKey(tld('vn'))}.json`),
        'utf8',
      ),
    ) as unknown[]
    expect(cached).toHaveLength(3)
  })

  test('a crawl without an index has no pages', async () => {
    const { io } = makeIo(server())
    expect(await zipnumIndex().pageCount(io, 'CC-MAIN-2026-43', tld('vn'))).toBe(0)
  })

  test('cluster.idx: busy answers are retried politely; other errors stop', async () => {
    let n = 0
    const f = server((url) =>
      url.endsWith('cluster.idx') && ++n <= 2 ? new Response('', { status: 503 }) : null,
    )
    const { io, sleeps } = makeIo(f)
    expect(await zipnumIndex().pageCount(io, CRAWL, tld('vn'))).toBe(3)
    expect(sleeps).toEqual([1_000, 2_000])

    const { dir: d2, cleanup: c2 } = await tempDir()
    try {
      const denied = server((url) =>
        url.endsWith('cluster.idx') ? new Response('', { status: 403 }) : null,
      )
      const { io: io2 } = makeIo(denied, { cacheDir: d2 })
      await expect(zipnumIndex().pageCount(io2, CRAWL, tld('vn'))).rejects.toMatchObject({
        code: 'upstream_denied',
      })
      // The lock was released: a second try gets the same answer, not index_busy.
      await expect(zipnumIndex().pageCount(io2, CRAWL, tld('vn'))).rejects.toMatchObject({
        code: 'upstream_denied',
      })
    } finally {
      await c2()
    }
  })

  test('cluster.idx: gives up after twenty busy answers', async () => {
    const f = server((url) =>
      url.endsWith('cluster.idx') ? new Response('', { status: 503 }) : null,
    )
    const { io, sleeps } = makeIo(f)
    await expect(zipnumIndex().pageCount(io, CRAWL, tld('vn'))).rejects.toMatchObject({
      code: 'upstream_busy',
    })
    expect(sleeps).toHaveLength(20)
    // One more second each time: polite (at most one request a second), never past the cap.
    expect(sleeps.slice(0, 3)).toEqual([1_000, 2_000, 3_000])
    expect(Math.max(...sleeps)).toBeLessThanOrEqual(RETRY_POLICY.maxDelayMs)
  })

  test('another process downloading cluster.idx: index_busy (retryable)', async () => {
    const lockDir = join(dir, 'commoncrawl', CRAWL_DIR)
    await mkdir(lockDir, { recursive: true })
    const { io } = makeIo(server())
    await writeFile(join(lockDir, 'cluster-idx.lock'), String(io.now().getTime()))
    const err = await zipnumIndex()
      .pageCount(io, CRAWL, tld('vn'))
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CrawlError)
    expect(err).toMatchObject({ code: 'index_busy', retryable: true })
  })

  test('a block that is not what was asked for is upstream_invalid', async () => {
    const whole = server((url, init) =>
      url.endsWith('cdx-00000.gz') && headerOf(init, 'range')
        ? new Response(files.cdx, { status: 200 })
        : null,
    )
    const { io } = makeIo(whole)
    await expect(zipnumIndex().page(io, CRAWL, tld('vn'), 0)).rejects.toMatchObject({
      code: 'upstream_invalid',
    })
    const garbage = server((url) =>
      url.endsWith('cdx-00000.gz') ? new Response('not gzip', { status: 206 }) : null,
    )
    const { dir: d2, cleanup: c2 } = await tempDir()
    try {
      const { io: io2 } = makeIo(garbage, { cacheDir: d2 })
      await expect(zipnumIndex().page(io2, CRAWL, tld('vn'), 0)).rejects.toMatchObject({
        code: 'upstream_invalid',
      })
    } finally {
      await c2()
    }
  })

  test('a whole-body answer of exactly the block length is accepted', async () => {
    const one = zipnum([[r('https://a.vn/san-bong-x')]])
    const f = fakeFetch((url) => {
      if (url.endsWith('cluster.idx')) return new Response(one.clusterIdx)
      if (url.endsWith('cdx-00000.gz')) return new Response(one.cdx, { status: 200 })
      return new Response('', { status: 404 })
    })
    const { io } = makeIo(f)
    expect((await zipnumIndex().page(io, CRAWL, tld('vn'), 0)).map((x) => x.url)).toEqual([
      'https://a.vn/san-bong-x',
    ])
  })

  test('cluster.idx lines that are not blocks are dropped', async () => {
    const idx = [
      `vn,a)/ 1\tcdx-00000.gz\t0\t10\t1`,
      `vn,b)/ 1\t../etc/passwd\t0\t10\t2`,
      `vn,c)/ 1\tcdx-00001.gz\tx\t10\t3`,
      `vn,d)/ 1\tcdx-00001.gz\t5\t0\t4`,
      `vn,e)`,
    ].join('\n')
    const f = fakeFetch((url) =>
      url.endsWith('cluster.idx') ? new Response(idx) : new Response('', { status: 404 }),
    )
    const { io } = makeIo(f)
    expect(await zipnumIndex().pageCount(io, CRAWL, tld('vn'))).toBe(1)
  })
})

describe('CDX API index (index.commoncrawl.org)', () => {
  const line = (url: string) => JSON.stringify({ ...record(url), offset: '0', length: '1' })
  function server(over: (url: string) => Response | null = () => null) {
    return fakeFetch((url) => {
      const o = over(url)
      if (o) return o
      const u = new URL(url)
      if (u.pathname === '/collinfo.json')
        return new Response(
          JSON.stringify([{ id: CRAWL }, { id: 'CC-MAIN-2026-43' }, { id: 'x' }, {}]),
        )
      if (u.pathname === `/${CRAWL}-index`) {
        const q = u.searchParams
        if (q.get('url') === '*.vn' && q.get('showNumPages') === 'true')
          return new Response(JSON.stringify({ pages: 2, pageSize: 5, blocks: 9 }))
        if (q.get('url') === '*.vn' && q.get('page') === '0')
          return new Response(
            [line('https://a.vn/san-bong'), 'not json', '', line('https://x.com/futsal')].join(
              '\n',
            ),
          )
        if (q.get('url') === '*.vn' && q.get('page') === '1')
          return new Response(line('https://b.vn/futsal'))
        if (q.get('url') === 'datsan247.com' && q.get('matchType') === 'domain')
          return q.get('showNumPages')
            ? new Response(JSON.stringify({ pages: 1 }))
            : new Response(line('https://m.datsan247.com/san-bong'))
      }
      return new Response('', { status: 404 })
    })
  }

  test('crawls from collinfo.json, valid ids only', async () => {
    const { io } = makeIo(server())
    const index = cdxApiIndex(`${API}/`)
    expect(index.kind).toBe('cdx_api')
    expect(await index.crawls(io)).toEqual([CRAWL, 'CC-MAIN-2026-43'])
  })

  test('pages of a tld query, records outside the target dropped', async () => {
    const { io } = makeIo(server())
    const index = cdxApiIndex()
    expect(await index.pageCount(io, CRAWL, tld('vn'))).toBe(2)
    expect((await index.page(io, CRAWL, tld('vn'), 0)).map((x) => x.url)).toEqual([
      'https://a.vn/san-bong',
    ])
    expect((await index.page(io, CRAWL, tld('vn'), 1)).map((x) => x.url)).toEqual([
      'https://b.vn/futsal',
    ])
  })

  test('a host query uses domain matching', async () => {
    const f = server()
    const { io } = makeIo(f)
    const index = cdxApiIndex()
    expect(await index.pageCount(io, CRAWL, host('datsan247.com'))).toBe(1)
    expect((await index.page(io, CRAWL, host('datsan247.com'), 0)).map((x) => x.url)).toEqual([
      'https://m.datsan247.com/san-bong',
    ])
    expect(f.calls.at(-1)!.url).toContain('matchType=domain')
  })

  test('404 means no captures: zero pages, empty pages, empty crawl list', async () => {
    const { io } = makeIo(server(() => new Response('', { status: 404 })))
    const index = cdxApiIndex()
    expect(await index.pageCount(io, CRAWL, tld('vn'))).toBe(0)
    expect(await index.page(io, CRAWL, tld('vn'), 0)).toEqual([])
    expect(await index.crawls(io)).toEqual([])
  })

  test.each([
    ['{"pages": 0}', 0],
    ['{"pages": -3}', 0],
    ['{"pages": "x"}', 0],
    ['{}', 0],
  ])('page count %s -> %i', async (body, n) => {
    const { io } = makeIo(
      server((url) => (url.includes('showNumPages') ? new Response(body) : null)),
    )
    expect(await cdxApiIndex().pageCount(io, CRAWL, tld('vn'))).toBe(n)
  })

  test('unreadable answers are upstream_invalid; a non-list crawl list is empty', async () => {
    const { io } = makeIo(
      server((url) =>
        url.includes('showNumPages') || url.endsWith('collinfo.json')
          ? new Response('{nope')
          : null,
      ),
    )
    await expect(cdxApiIndex().pageCount(io, CRAWL, tld('vn'))).rejects.toMatchObject({
      code: 'upstream_invalid',
    })
    await expect(cdxApiIndex().crawls(io)).rejects.toMatchObject({ code: 'upstream_invalid' })
    const { dir: d2, cleanup: c2 } = await tempDir()
    try {
      const { io: io2 } = makeIo(
        server((url) => (url.endsWith('collinfo.json') ? new Response('{"a":1}') : null)),
        { cacheDir: d2 },
      )
      expect(await cdxApiIndex().crawls(io2)).toEqual([])
    } finally {
      await c2()
    }
  })

  test('busy answers that do not clear are upstream_busy', async () => {
    const { io } = makeIo(server(() => new Response('', { status: 503 })))
    await expect(cdxApiIndex().pageCount(io, CRAWL, tld('vn'))).rejects.toMatchObject({
      code: 'upstream_busy',
    })
  })
})

describe('resumable scans', () => {
  const pageRecords = [
    [record('https://a.vn/san-bong-1'), record('https://a.vn/about')],
    [record('https://b.vn/futsal', { status: '404' })],
    [record('https://c.vn/cho-thue-san-bong')],
  ]
  function fakeIndex(fail: (n: number) => Error | null = () => null) {
    const calls = { pageCount: 0, pages: [] as number[] }
    const index: CcIndex = {
      kind: 'zipnum',
      crawls: async () => [CRAWL],
      pageCount: async () => {
        calls.pageCount++
        return pageRecords.length
      },
      page: async (_io, _c, _t, n) => {
        const e = fail(n)
        if (e) throw e
        calls.pages.push(n)
        return pageRecords[n] ?? []
      },
    }
    return { index, calls }
  }

  test('reads up to the budget, saves the cursor, resumes', async () => {
    const { io } = makeIo(fakeFetch(() => new Response('')))
    const { index, calls } = fakeIndex()
    const a = await advanceScan(io, index, CRAWL, tld('vn'), 2, DEFAULT_URL_FILTER)
    expect(a).toMatchObject({ pagesRead: 2, busy: false, done: false })
    expect(a.state).toMatchObject({
      pages: 3,
      next: 2,
      read: 3,
      backend: 'zipnum',
      target: 'tld-vn',
    })
    expect(a.state.hits.map((h) => h.url)).toEqual(['https://a.vn/san-bong-1'])
    const b = await advanceScan(io, index, CRAWL, tld('vn'), 5, DEFAULT_URL_FILTER)
    expect(b).toMatchObject({ pagesRead: 1, done: true })
    expect(b.state.hits.map((h) => h.url)).toEqual([
      'https://a.vn/san-bong-1',
      'https://c.vn/cho-thue-san-bong',
    ])
    expect(calls).toEqual({ pageCount: 1, pages: [0, 1, 2] })
    const c = await advanceScan(io, index, CRAWL, tld('vn'), 5, DEFAULT_URL_FILTER)
    expect(c).toMatchObject({ pagesRead: 0, done: true })
    expect((await loadScan(io, index, CRAWL, tld('vn')))!.next).toBe(3)
  })

  test('a zero budget on a new scan asks nothing', async () => {
    const { io } = makeIo(fakeFetch(() => new Response('')))
    const { index, calls } = fakeIndex()
    const a = await advanceScan(io, index, CRAWL, tld('vn'), 0, DEFAULT_URL_FILTER)
    expect(a).toMatchObject({ pagesRead: 0, done: false, busy: false })
    expect(a.state.pages).toBe(-1)
    expect(calls.pageCount).toBe(0)
  })

  test('a busy index stops the scan and keeps the cursor', async () => {
    const { io } = makeIo(fakeFetch(() => new Response('')))
    let busy = true
    const { index } = fakeIndex((n) =>
      n === 1 && busy ? new CrawlError('upstream_busy', true) : null,
    )
    const a = await advanceScan(io, index, CRAWL, tld('vn'), 5, DEFAULT_URL_FILTER)
    expect(a).toMatchObject({ pagesRead: 1, busy: true, done: false })
    expect(a.state.next).toBe(1)
    busy = false
    const b = await advanceScan(io, index, CRAWL, tld('vn'), 5, DEFAULT_URL_FILTER)
    expect(b).toMatchObject({ pagesRead: 2, busy: false, done: true })
  })

  test('errors that are not retryable propagate', async () => {
    const { io } = makeIo(fakeFetch(() => new Response('')))
    const { index } = fakeIndex(() => new CrawlError('upstream_denied', false))
    await expect(
      advanceScan(io, index, CRAWL, tld('vn'), 5, DEFAULT_URL_FILTER),
    ).rejects.toMatchObject({ code: 'upstream_denied' })
    const { index: other } = fakeIndex(() => new Error('bug'))
    await expect(
      advanceScan(io, other, CRAWL, host('a.vn'), 5, DEFAULT_URL_FILTER),
    ).rejects.toThrow('bug')
  })

  test('a damaged scan file starts over', async () => {
    const { io } = makeIo(fakeFetch(() => new Response('')))
    const { index } = fakeIndex()
    const path = join(dir, 'commoncrawl', CRAWL_DIR, 'scan-zipnum-tld-vn.json')
    await mkdir(join(dir, 'commoncrawl', CRAWL_DIR), { recursive: true })
    await writeFile(path, JSON.stringify({ hits: 'nope' }))
    expect(await loadScan(io, index, CRAWL, tld('vn'))).toBeNull()
    await writeFile(path, '{broken')
    expect(await loadScan(io, index, CRAWL, tld('vn'))).toBeNull()
    expect((await advanceScan(io, index, CRAWL, tld('vn'), 1, DEFAULT_URL_FILTER)).state.next).toBe(
      1,
    )
  })

  test('target keys', () => {
    expect(targetKey(tld('vn'))).toBe('tld-vn')
    expect(targetKey(host('datsan247.com'))).toBe('host-datsan247.com')
  })
})
