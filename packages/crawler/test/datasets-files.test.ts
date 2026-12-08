import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  downloadFile,
  exists,
  md5File,
  readBytes,
  readJson,
  safeFileName,
  statusError,
  tryLock,
  writeBytes,
  writeJson,
} from '../src/datasets/files'
import { CrawlError } from '../src/errors'
import { fakeFetch } from './helpers'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'scm-files-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const md5 = (b: Uint8Array | string) => createHash('md5').update(b).digest('hex')
const opts = { userAgent: 'test-agent/1', maxBytes: 10_000_000, timeoutMs: 5_000 }

async function codeOf(p: Promise<unknown>) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  )
  expect(e).toBeInstanceOf(CrawlError)
  return { code: (e as CrawlError).code, retryable: (e as CrawlError).retryable }
}

/** A body in chunks; optionally failing after the chunks. */
function chunked(chunks: Uint8Array[], fail?: Error) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch)
      if (fail) c.error(fail)
      else c.close()
    },
  })
}

describe('safeFileName', () => {
  test.each([
    ['Vietnam-261207.osm.pbf', 'vietnam-261207.osm.pbf'],
    ['../../etc/passwd', 'etc-passwd'],
    ['a b/c', 'a-b-c'],
    ['...', 'file'],
    ['', 'file'],
    ['x'.repeat(200), 'x'.repeat(120)],
  ])('%s -> %s', (name, want) => {
    expect(safeFileName(name)).toBe(want)
  })
})

describe('statusError', () => {
  test.each([
    [200, null, null],
    [206, null, null],
    [429, 'upstream_busy', true],
    [503, 'upstream_busy', true],
    [504, 'upstream_busy', true],
    [500, 'upstream_error', true],
    [401, 'upstream_denied', false],
    [403, 'upstream_denied', false],
    [404, 'not_found', false],
    [410, 'not_found', false],
    [400, 'upstream_rejected', false],
  ])('%i -> %s', (status, code, retryable) => {
    const e = statusError(status)
    if (code === null) expect(e).toBeNull()
    else expect(e).toMatchObject({ code, retryable })
  })
})

describe('downloadFile', () => {
  test('streams to the target with md5 and sha256, final URL and Last-Modified', async () => {
    // Over a megabyte in 64 KB chunks: the file stream has to drain.
    const chunks = Array.from({ length: 20 }, (_, i) => new Uint8Array(64 * 1024).fill(i))
    const all = Buffer.concat(chunks)
    const f = fakeFetch(() => {
      const res = new Response(chunked(chunks), {
        headers: { 'last-modified': 'Mon, 07 Dec 2026 21:00:00 GMT' },
      })
      Object.defineProperty(res, 'url', { value: 'https://example.org/dated.pbf' })
      return res
    })
    const target = join(dir, 'sub', 'out.pbf')
    const r = await downloadFile(f, 'https://example.org/latest.pbf', target, opts)
    expect(r).toEqual({
      url: 'https://example.org/dated.pbf',
      bytes: all.length,
      md5: md5(all),
      sha256: createHash('sha256').update(all).digest('hex'),
      lastModified: 'Mon, 07 Dec 2026 21:00:00 GMT',
    })
    expect(md5(await readFile(target))).toBe(md5(all))
    expect(await readdir(join(dir, 'sub'))).toEqual(['out.pbf'])
    const init = f.calls[0]!.init!
    expect((init.headers as Record<string, string>)['user-agent']).toBe('test-agent/1')
    expect(init.redirect).toBe('follow')
  })

  test('an empty answer without a body is an empty file at the asked URL', async () => {
    const f = fakeFetch(() => new Response(null, { status: 200 }))
    const r = await downloadFile(f, 'https://example.org/x', join(dir, 'x'), opts)
    expect(r).toMatchObject({
      url: 'https://example.org/x',
      bytes: 0,
      md5: md5(''),
      lastModified: null,
    })
  })

  test('status errors map to codes, nothing written', async () => {
    for (const [status, code] of [
      [404, 'not_found'],
      [503, 'upstream_busy'],
      [403, 'upstream_denied'],
    ] as const) {
      const f = fakeFetch(() => new Response('no', { status }))
      expect((await codeOf(downloadFile(f, 'https://e.org/x', join(dir, 'x'), opts))).code).toBe(
        code,
      )
    }
    expect(await readdir(dir)).toEqual([])
  })

  test('network failures and timeouts are retryable', async () => {
    const boom = fakeFetch(() => {
      throw new TypeError('fetch failed')
    })
    expect(await codeOf(downloadFile(boom, 'https://e.org/x', join(dir, 'x'), opts))).toEqual({
      code: 'network_error',
      retryable: true,
    })
    for (const name of ['TimeoutError', 'AbortError']) {
      const slow = fakeFetch(() => {
        throw Object.assign(new Error('t'), { name })
      })
      expect((await codeOf(downloadFile(slow, 'https://e.org/x', join(dir, 'x'), opts))).code).toBe(
        'timeout',
      )
    }
  })

  test('too large by Content-Length or while streaming, no partial file left', async () => {
    const declared = fakeFetch(
      () => new Response('abc', { headers: { 'content-length': '999999' } }),
    )
    const small = { ...opts, maxBytes: 10 }
    expect(await codeOf(downloadFile(declared, 'https://e.org/x', join(dir, 'x'), small))).toEqual({
      code: 'too_large',
      retryable: false,
    })
    const streamed = fakeFetch(() => new Response(chunked([new Uint8Array(8), new Uint8Array(8)])))
    expect(
      (await codeOf(downloadFile(streamed, 'https://e.org/x', join(dir, 'x'), small))).code,
    ).toBe('too_large')
    expect(await readdir(dir)).toEqual([])
  })

  test('a body that breaks mid-way fails retryably and leaves nothing', async () => {
    const broken = fakeFetch(() => new Response(chunked([new Uint8Array(5)], new Error('reset'))))
    expect((await codeOf(downloadFile(broken, 'https://e.org/x', join(dir, 'x'), opts))).code).toBe(
      'network_error',
    )
    const timed = fakeFetch(
      () =>
        new Response(
          chunked([new Uint8Array(5)], Object.assign(new Error('t'), { name: 'TimeoutError' })),
        ),
    )
    expect((await codeOf(downloadFile(timed, 'https://e.org/x', join(dir, 'x'), opts))).code).toBe(
      'timeout',
    )
    expect(await readdir(dir)).toEqual([])
  })
})

describe('small files', () => {
  test('md5File and exists', async () => {
    const p = join(dir, 'a.bin')
    expect(await exists(p)).toBe(false)
    await writeFile(p, 'hello')
    expect(await exists(p)).toBe(true)
    expect(await md5File(p)).toBe(md5('hello'))
  })

  test('JSON round trip, atomic; missing or broken reads as null', async () => {
    const p = join(dir, 'deep', 'state.json')
    expect(await readJson(p)).toBeNull()
    await writeJson(p, { a: 1, b: ['x'] })
    expect(await readJson(p)).toEqual({ a: 1, b: ['x'] })
    expect(await readdir(join(dir, 'deep'))).toEqual(['state.json'])
    await writeFile(p, '{not json')
    expect(await readJson(p)).toBeNull()
  })

  test('bytes round trip; missing reads as null', async () => {
    const p = join(dir, 'b', 'c.bin')
    expect(await readBytes(p)).toBeNull()
    await writeBytes(p, new Uint8Array([1, 2, 3]))
    expect([...(await readBytes(p))!]).toEqual([1, 2, 3])
  })
})

describe('tryLock', () => {
  const t0 = new Date('2026-12-09T00:00:00Z')
  const clock = (d: Date) => () => d

  test('one holder at a time; released, it can be taken again', async () => {
    const release = await tryLock(join(dir, 'l'), 'Job One', clock(t0), 60_000)
    expect(release).toBeTypeOf('function')
    expect(await readdir(join(dir, 'l'))).toEqual(['job-one.lock'])
    expect(await tryLock(join(dir, 'l'), 'Job One', clock(t0), 60_000)).toBeNull()
    await release!()
    const again = await tryLock(join(dir, 'l'), 'Job One', clock(t0), 60_000)
    expect(again).not.toBeNull()
    await again!()
  })

  test('a stale lock (a dead process) is taken over', async () => {
    const first = await tryLock(dir, 'x', clock(t0), 60_000)
    expect(first).not.toBeNull()
    const later = new Date(t0.getTime() + 61_000)
    const second = await tryLock(dir, 'x', clock(later), 60_000)
    expect(second).not.toBeNull()
    expect(await readFile(join(dir, 'x.lock'), 'utf8')).toBe(String(later.getTime()))
  })

  test('an unreadable lock file counts as stale', async () => {
    await writeFile(join(dir, 'y.lock'), 'garbage')
    expect(await tryLock(dir, 'y', clock(t0), 60_000)).not.toBeNull()
  })

  test('other file system errors are thrown', async () => {
    // The lock directory is a file.
    await writeFile(join(dir, 'file'), '')
    await expect(tryLock(join(dir, 'file'), 'z', clock(t0), 60_000)).rejects.toThrow()
  })
})
