import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { surtHost, type CdxRecord } from '../src/commoncrawl/cdx'

/*
 * Common Crawl test doubles: WARC records, zipnum index files and a fake data host that
 * serves them by byte range, like data.commoncrawl.org.
 */

export const CRAWL = 'CC-MAIN-2026-47'
export const WARC_FILE = `crawl-data/${CRAWL}/segments/1/warc/CC-MAIN-1-00001.warc.gz`

const enc = new TextEncoder()
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** One WARC response record (plain bytes; gzip it for the stored form). */
export function warcRecord(o: {
  url?: string
  type?: string
  date?: string | null
  status?: string
  httpHeaders?: Record<string, string>
  body?: string | Uint8Array
  /** Overrides the declared Content-Length of the block. */
  contentLength?: number
}): Uint8Array {
  const body = typeof o.body === 'string' ? enc.encode(o.body) : (o.body ?? enc.encode(''))
  const http = enc.encode(
    [
      `HTTP/1.1 ${o.status ?? '200 OK'}`,
      ...Object.entries(o.httpHeaders ?? { 'Content-Type': 'text/html; charset=UTF-8' }).map(
        ([k, v]) => `${k}: ${v}`,
      ),
      '',
      '',
    ].join('\r\n'),
  )
  const block = concat(http, body)
  const headers = [
    'WARC/1.0',
    `WARC-Type: ${o.type ?? 'response'}`,
    ...(o.date === null ? [] : [`WARC-Date: ${o.date ?? '2026-11-20T10:10:10Z'}`]),
    ...(o.url ? [`WARC-Target-URI: ${o.url}`] : []),
    `Content-Length: ${o.contentLength ?? block.length}`,
    '',
    '',
  ].join('\r\n')
  return concat(enc.encode(headers), block, enc.encode('\r\n\r\n'))
}

export const gz = (b: Uint8Array | string) =>
  new Uint8Array(gzipSync(typeof b === 'string' ? enc.encode(b) : b))

/** A zipnum index line for a record. */
export const cdxLine = (r: CdxRecord) =>
  `${r.urlkey} ${r.timestamp} ${JSON.stringify({
    url: r.url,
    mime: r.mime,
    status: r.status,
    filename: r.filename,
    offset: String(r.offset),
    length: String(r.length),
    charset: r.charset,
    languages: r.languages,
  })}`

export const record = (url: string, over: Partial<CdxRecord> = {}): CdxRecord => {
  const u = new URL(url)
  return {
    urlkey: `${surtHost(u.hostname)})${u.pathname}`,
    timestamp: '20261120101010',
    url,
    mime: 'text/html',
    status: '200',
    filename: WARC_FILE,
    offset: 0,
    length: 1,
    charset: 'UTF-8',
    languages: 'vie',
    ...over,
  }
}

/**
 * Zipnum files from blocks of index lines: cdx-00000.gz holds every block as its own gzip
 * member, cluster.idx one line per block (first key, file, offset, length).
 */
export function zipnum(blocks: string[][]) {
  const members = blocks.map((lines) => gz(lines.join('\n') + '\n'))
  let offset = 0
  const idx: string[] = []
  blocks.forEach((lines, i) => {
    const first = lines[0]!.split(' ').slice(0, 2).join(' ')
    idx.push(`${first}\tcdx-00000.gz\t${offset}\t${members[i]!.length}\t${i + 1}`)
    offset += members[i]!.length
  })
  return { clusterIdx: idx.join('\n') + '\n', cdx: concat(...members) }
}

/** A byte-range answer like S3's (206), or the whole body without a Range header. */
export function rangeResponse(all: Uint8Array, range: string | null): Response {
  const m = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null
  if (!m) return new Response(all, { status: 200 })
  const part = all.slice(Number(m[1]), Number(m[2]) + 1)
  return new Response(part, {
    status: 206,
    headers: { 'content-range': `bytes ${m[1]}-${m[2]}/${all.length}` },
  })
}

export const headerOf = (init: RequestInit | undefined, name: string): string | null => {
  const h = init?.headers
  if (!h) return null
  if (h instanceof Headers) return h.get(name)
  if (Array.isArray(h)) return h.find(([k]) => k.toLowerCase() === name)?.[1] ?? null
  const rec = h as Record<string, string>
  const key = Object.keys(rec).find((k) => k.toLowerCase() === name)
  return key ? rec[key]! : null
}

export async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'scm-cc-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
