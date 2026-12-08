import { gunzipSync } from 'node:zlib'
import { CrawlError } from '../errors'

/*
 * One WARC record, as Common Crawl stores it: a gzip member holding WARC headers, the HTTP
 * response headers and the payload (pure). Common Crawl stores payloads already de-chunked
 * and decompressed and renames the transfer headers to X-Crawler-*, so the body is the page.
 */

export type WarcResponse = {
  warcType: string
  targetUri: string | null
  /** Capture time (ISO 8601). */
  date: string | null
  httpStatus: number
  headers: Record<string, string>
  body: Uint8Array
}

function indexOfCrlf2(b: Uint8Array, from: number): number {
  for (let i = from; i + 3 < b.length; i++) {
    if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i
  }
  return -1
}

function headerBlock(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\r\n').slice(1)) {
    const at = line.indexOf(':')
    if (at <= 0) continue
    out[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  return out
}

const latin1 = new TextDecoder('latin1')

/** A WARC-Date as ISO 8601; null when missing or unreadable (never a RangeError). */
function isoDate(v: string | undefined): string | null {
  const t = v ? Date.parse(v) : NaN
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

/** Reads a gzipped (or plain) WARC response record. Throws `warc_invalid` on anything else. */
export function parseWarcRecord(bytes: Uint8Array, maxBytes = 8 * 1024 * 1024): WarcResponse {
  let raw: Uint8Array
  try {
    raw =
      bytes[0] === 0x1f && bytes[1] === 0x8b
        ? gunzipSync(bytes, { maxOutputLength: maxBytes })
        : bytes
  } catch {
    throw new CrawlError('warc_invalid', false)
  }
  const warcEnd = indexOfCrlf2(raw, 0)
  if (warcEnd < 0) throw new CrawlError('warc_invalid', false)
  const warcText = latin1.decode(raw.subarray(0, warcEnd))
  if (!warcText.startsWith('WARC/')) throw new CrawlError('warc_invalid', false)
  const warc = headerBlock(warcText)
  if (warc['warc-type'] !== 'response') throw new CrawlError('warc_not_response', false)
  const blockStart = warcEnd + 4
  const declared = Number(warc['content-length'])
  const blockEnd = Number.isFinite(declared)
    ? Math.min(raw.length, blockStart + declared)
    : raw.length
  const block = raw.subarray(blockStart, blockEnd)
  const httpEnd = indexOfCrlf2(block, 0)
  if (httpEnd < 0) throw new CrawlError('warc_invalid', false)
  const httpText = latin1.decode(block.subarray(0, httpEnd))
  const status = /^HTTP\/[\d.]+\s+(\d{3})/.exec(httpText)
  if (!status) throw new CrawlError('warc_invalid', false)
  return {
    warcType: warc['warc-type'],
    targetUri: warc['warc-target-uri'] ?? null,
    date: isoDate(warc['warc-date']),
    httpStatus: Number(status[1]),
    headers: headerBlock(httpText),
    body: block.slice(httpEnd + 4),
  }
}

const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i

/**
 * The page as text: the charset from the HTTP header, else a <meta> in the first 4 KB, else
 * the index's detected charset, else UTF-8. An unknown label falls back to UTF-8.
 */
export function decodeBody(
  body: Uint8Array,
  contentType: string | undefined,
  hint: string | null,
): string {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType ?? '')?.[1]
  const fromMeta = META_CHARSET.exec(latin1.decode(body.subarray(0, 4096)))?.[1]
  const label = (fromHeader ?? fromMeta ?? hint ?? 'utf-8').toLowerCase()
  try {
    return new TextDecoder(label).decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}

/**
 * Scripts out, structured data in: archived pages may carry third-party scripts with account
 * data (the reason datsan247 pages are sanitised); JSON-LD stays for the rules extractor.
 */
export function stripArchivedScripts(html: string): string {
  return html.replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script\s*>/gi, '')
}
