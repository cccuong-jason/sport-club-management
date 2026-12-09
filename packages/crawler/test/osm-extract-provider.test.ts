import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { CrawlError } from '../src/errors'
import { extractProvider, parseMd5File, type ExtractConfig } from '../src/osm-extract/extract'
import { fakeFetch } from './helpers'
import { buildPbf, ring, squareNodes, type PbfSpec } from './osm-extract-helpers'

const URL_LATEST = 'https://dl.example.org/asia/vn-latest.osm.pbf'
const T_REPL = 1_765_000_000

const spec = (name: string, withTime = true): PbfSpec => ({
  sorted: true,
  ...(withTime ? { replicationTimestamp: T_REPL, sequence: 12 } : {}),
  nodes: [
    ...squareNodes(1, 10.7, 106.7, 40),
    { id: 100, lat: 10.8, lng: 106.8, tags: { leisure: 'pitch', sport: 'soccer', name: name } },
  ],
  ways: [{ id: 5, refs: ring(1), tags: { leisure: 'pitch', sport: 'soccer', name: 'Way Pitch' } }],
})

let fileA: Uint8Array
let fileB: Uint8Array
let fileC: Uint8Array
beforeAll(async () => {
  fileA = await buildPbf(spec('Point A'))
  fileB = await buildPbf(spec('Point B'))
  fileC = await buildPbf(spec('Point C', false))
})

const md5 = (b: Uint8Array) => createHash('md5').update(b).digest('hex')

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'scm-extract-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** A server for the extract and its .md5; swap what it serves between calls. */
function server(initial: Uint8Array, dated = 'vn-261207.osm.pbf') {
  const state = {
    file: initial,
    dated,
    /** md5 answers to serve in order (then the file's own). */
    md5s: [] as string[],
    md5Status: 200,
    fileStatus: 200,
  }
  const fetch = fakeFetch((url) => {
    if (url.endsWith('.md5')) {
      if (state.md5Status !== 200) return new Response('x', { status: state.md5Status })
      const sum = state.md5s.shift() ?? md5(state.file)
      return new Response(`${sum}  ${state.dated}\n`)
    }
    if (state.fileStatus !== 200) return new Response('x', { status: state.fileStatus })
    const res = new Response(state.file.slice())
    Object.defineProperty(res, 'url', {
      value: `https://dl.example.org/asia/${state.dated}`,
    })
    return res
  })
  const count = (suffix: string) => fetch.calls.filter((c) => c.url.endsWith(suffix)).length
  return { state, fetch, md5Calls: () => count('.md5'), fileCalls: () => count('.pbf') }
}

function clock(start = '2026-12-09T00:00:00Z') {
  let t = Date.parse(start)
  return {
    now: () => new Date(t),
    advanceHours(h: number) {
      t += h * 3_600_000
    },
  }
}

const provider = (s: ReturnType<typeof server>, c = clock(), over: Partial<ExtractConfig> = {}) =>
  extractProvider({
    url: URL_LATEST,
    cacheDir: dir,
    fetch: s.fetch,
    userAgent: 'test-agent/1',
    now: c.now,
    ...over,
  })

async function codeOf(p: Promise<unknown>) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(CrawlError)
  return (e as CrawlError).code
}

describe('parseMd5File', () => {
  test.each([
    ['0123456789abcdef0123456789ABCDEF  vn.osm.pbf\n', '0123456789abcdef0123456789abcdef'],
    ['  0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef'],
    ['not a sum', null],
    ['0123456789abcdef0123456789abcdefff  x', null],
    ['', null],
  ])('%j -> %s', (text, want) => {
    expect(parseMd5File(text)).toBe(want)
  })
})

describe('extractProvider', () => {
  test('first prepare downloads, verifies, parses and caches', async () => {
    const s = server(fileA)
    const p = provider(s)
    const r = await p.prepare()
    expect(r).toMatchObject({
      version: new Date(T_REPL * 1000).toISOString(),
      md5: md5(fileA),
      sourceUrl: 'https://dl.example.org/asia/vn-261207.osm.pbf',
      bytes: fileA.length,
      downloadedAt: '2026-12-09T00:00:00.000Z',
      downloaded: true,
      header: { sequence: 12 },
      parse: { passes: 2, missingGeometry: 0 },
      cluster: { pitches: 2, venues: 2 },
    })
    expect(r.venues.map((v) => v.name)).toEqual(['Point A', 'Way Pitch'])
    expect((await readdir(dir)).sort()).toEqual([
      'extract.json',
      `venues-${md5(fileA)}.json`,
      'vn-261207.osm.pbf',
    ])
    expect(s.fetch.calls[0]!.url).toBe(`${URL_LATEST}.md5`)
    expect((s.fetch.calls[1]!.init!.headers as Record<string, string>)['user-agent']).toBe(
      'test-agent/1',
    )
  })

  test('within minCheckHours nothing is asked; a new process reads the cached venues', async () => {
    const s = server(fileA)
    const c = clock()
    await provider(s, c).prepare()
    c.advanceHours(19)
    const again = provider(s, c, {
      // Proves the parse is not run again: opening the file would fail.
      open: () => () => {
        throw new Error('parsed again')
      },
    })
    const r = await again.prepare()
    expect(r.downloaded).toBe(false)
    expect(r.venues).toHaveLength(2)
    expect(s.md5Calls()).toBe(1)
    expect(s.fileCalls()).toBe(1)
  })

  test('after minCheckHours an unchanged md5 costs one small request', async () => {
    const s = server(fileA)
    const c = clock()
    const p = provider(s, c, { minCheckHours: 2 })
    await p.prepare()
    c.advanceHours(3)
    const r = await p.prepare()
    expect(r.downloaded).toBe(false)
    expect(s.md5Calls()).toBe(2)
    expect(s.fileCalls()).toBe(1)
    const manifest = JSON.parse(await readFile(join(dir, 'extract.json'), 'utf8'))
    expect(manifest.checkedAt).toBe('2026-12-09T03:00:00.000Z')
    expect(manifest.downloadedAt).toBe('2026-12-09T00:00:00.000Z')
  })

  test('a new extract is downloaded, the old file removed', async () => {
    const s = server(fileA)
    const c = clock()
    const p = provider(s, c)
    await p.prepare()
    s.state.file = fileB
    s.state.dated = 'vn-261214.osm.pbf'
    c.advanceHours(24 * 7)
    const r = await p.prepare()
    expect(r).toMatchObject({ downloaded: true, md5: md5(fileB) })
    expect(r.venues.map((v) => v.name)).toContain('Point B')
    const files = await readdir(dir)
    expect(files).toContain('vn-261214.osm.pbf')
    expect(files).not.toContain('vn-261207.osm.pbf')
  })

  test('an extract without a replication time is versioned by its download time', async () => {
    const s = server(fileC)
    const r = await provider(s).prepare()
    expect(r.version).toBe('2026-12-09T00:00:00.000Z')
  })

  test('a checksum that does not match twice fails retryably; nothing kept', async () => {
    const s = server(fileA)
    s.state.md5s = ['0'.repeat(32), '1'.repeat(32)]
    expect(await codeOf(provider(s).prepare())).toBe('checksum_mismatch')
    expect(await readdir(dir)).toEqual([])
    expect(s.md5Calls()).toBe(2)
  })

  test('replaced while downloading: the md5 read again matches', async () => {
    const s = server(fileA)
    s.state.md5s = ['0'.repeat(32)]
    const r = await provider(s).prepare()
    expect(r.md5).toBe(md5(fileA))
  })

  test('server errors on the checksum or the file keep their codes', async () => {
    const s = server(fileA)
    s.state.md5Status = 404
    expect(await codeOf(provider(s).prepare())).toBe('not_found')
    s.state.md5Status = 503
    expect(await codeOf(provider(s).prepare())).toBe('upstream_busy')
    s.state.md5Status = 200
    s.state.fileStatus = 503
    expect(await codeOf(provider(s).prepare())).toBe('upstream_busy')
  })

  test('a broken checksum file or no network', async () => {
    const bad = fakeFetch(() => new Response('<html>oops</html>'))
    expect(
      await codeOf(
        extractProvider({ url: URL_LATEST, cacheDir: dir, fetch: bad, userAgent: 'x' }).prepare(),
      ),
    ).toBe('upstream_invalid')
    const down = fakeFetch(() => {
      throw new TypeError('fetch failed')
    })
    expect(
      await codeOf(
        extractProvider({ url: URL_LATEST, cacheDir: dir, fetch: down, userAgent: 'x' }).prepare(),
      ),
    ).toBe('network_error')
  })

  test('another process holding the lock: extract_busy (retryable)', async () => {
    const c = clock()
    await writeFile(join(dir, 'osm-extract.lock'), String(c.now().getTime()))
    const e = await provider(server(fileA), c)
      .prepare()
      .catch((x: unknown) => x)
    expect(e).toMatchObject({ code: 'extract_busy', retryable: true })
  })

  test('concurrent callers in one process share one prepare', async () => {
    const s = server(fileA)
    const p = provider(s)
    const [a, b, c] = await Promise.all([p.prepare(), p.prepare(), p.prepare()])
    expect(s.fileCalls()).toBe(1)
    expect(a.downloaded).toBe(true)
    expect(b.downloaded).toBe(false)
    expect(c.venues).toEqual(a.venues)
    // The lock is released afterwards.
    expect(await readdir(dir)).not.toContain('osm-extract.lock')
  })

  test('a file damaged on disk is refused, then downloaded again', async () => {
    const s = server(fileA)
    const c = clock()
    await provider(s, c).prepare()
    await rm(join(dir, `venues-${md5(fileA)}.json`))
    await writeFile(join(dir, 'vn-261207.osm.pbf'), 'corrupted')
    const p = provider(s, c)
    expect(await codeOf(p.prepare())).toBe('checksum_mismatch')
    expect(await readdir(dir)).not.toContain('extract.json')
    const r = await p.prepare()
    expect(r).toMatchObject({ downloaded: true, md5: md5(fileA) })
    expect(s.fileCalls()).toBe(2)
  })

  test('a cached venues file of another format is parsed again', async () => {
    const s = server(fileA)
    const c = clock()
    await provider(s, c).prepare()
    await writeFile(join(dir, `venues-${md5(fileA)}.json`), JSON.stringify({ format: 'old' }))
    const r = await provider(s, c).prepare()
    expect(r.venues).toHaveLength(2)
    expect(s.fileCalls()).toBe(1)
  })
})

describe('extractProvider: anchors of unnamed venues (ADR 0040)', () => {
  test('an unnamed venue carries its nearest road; named venues carry none; the cache keeps them', async () => {
    const file = await buildPbf({
      sorted: true,
      replicationTimestamp: T_REPL,
      nodes: [
        ...squareNodes(1, 10.7, 106.7, 40),
        {
          id: 100,
          lat: 10.8,
          lng: 106.8,
          tags: { leisure: 'pitch', sport: 'soccer', name: 'Named' },
        },
        { id: 200, lat: 10.7 + 80 / 111_320, lng: 106.69 },
        { id: 201, lat: 10.7 + 80 / 111_320, lng: 106.71 },
      ],
      ways: [
        { id: 5, refs: ring(1), tags: { leisure: 'pitch', sport: 'soccer' } },
        { id: 50, refs: [200, 201], tags: { highway: 'residential', name: 'Lotus Street' } },
      ],
    })
    const s = server(file)
    const r = await provider(s).prepare()
    const unnamed = r.venues.find((v) => v.name === null)!
    expect(unnamed.anchors?.street).toMatchObject({ ref: 'way/50', name: 'Lotus Street' })
    expect(unnamed.anchors?.landmark).toBeNull()
    expect(r.venues.find((v) => v.name === 'Named')!.anchors).toBeUndefined()
    expect(r.parse.anchors).toEqual({ streets: 1, landmarks: 0, localities: 0 })
    // A second process reads the cached venues with their anchors.
    const again = await provider(s).prepare()
    expect(again.venues).toEqual(r.venues)
  })
})
