import { describe, expect, test } from 'vitest'
import { decodeBody, parseWarcRecord, stripArchivedScripts } from '../src/commoncrawl/warc'
import { CrawlError } from '../src/errors'
import { gz, warcRecord } from './commoncrawl-helpers'

const codeOf = (f: () => unknown) => {
  try {
    f()
  } catch (e) {
    expect(e).toBeInstanceOf(CrawlError)
    return (e as CrawlError).code
  }
  return null
}

describe('parseWarcRecord', () => {
  const rec = warcRecord({
    url: 'https://a.vn/san-bong',
    httpHeaders: { 'Content-Type': 'text/html; charset=UTF-8', 'X-Crawler-Content-Length': '9' },
    body: '<p>hi</p>',
  })

  test.each([
    ['plain', rec],
    ['gzipped', gz(rec)],
  ])('reads a %s response record', (_, bytes) => {
    const r = parseWarcRecord(bytes)
    expect(r).toMatchObject({
      warcType: 'response',
      targetUri: 'https://a.vn/san-bong',
      date: '2026-11-20T10:10:10.000Z',
      httpStatus: 200,
      headers: { 'content-type': 'text/html; charset=UTF-8', 'x-crawler-content-length': '9' },
    })
    expect(new TextDecoder().decode(r.body)).toBe('<p>hi</p>')
  })

  test('the block ends at Content-Length (trailing bytes are not the page)', () => {
    const full = warcRecord({ body: '<p>hello</p>' })
    const declared = warcRecord({ body: '<p>hello</p>', contentLength: 0 })
    expect(new TextDecoder().decode(parseWarcRecord(full).body)).toBe('<p>hello</p>')
    // A declared length shorter than the HTTP headers leaves no HTTP block at all.
    expect(codeOf(() => parseWarcRecord(declared))).toBe('warc_invalid')
    const short = warcRecord({
      body: '<p>hello</p>',
      httpHeaders: {},
      contentLength: 'HTTP/1.1 200 OK\r\n\r\n'.length + 4,
    })
    expect(new TextDecoder().decode(parseWarcRecord(short).body)).toBe('<p>h')
  })

  test('a missing or unreadable Content-Length reads to the end', () => {
    const r = parseWarcRecord(warcRecord({ body: 'x', contentLength: Number.NaN }))
    // The record separator after the block is read as part of the page.
    expect(new TextDecoder().decode(r.body)).toBe('x\r\n\r\n')
  })

  test('no WARC-Date or an unreadable one: null', () => {
    expect(parseWarcRecord(warcRecord({ date: null })).date).toBeNull()
    expect(parseWarcRecord(warcRecord({ date: 'yesterday-ish' })).date).toBeNull()
    expect(parseWarcRecord(warcRecord({})).targetUri).toBeNull()
  })

  test('non-200 statuses are reported, not rejected', () => {
    expect(parseWarcRecord(warcRecord({ status: '404 Not Found' })).httpStatus).toBe(404)
  })

  test.each([
    ['a request record', warcRecord({ type: 'request' }), 'warc_not_response'],
    ['a metadata record', gz(warcRecord({ type: 'metadata' })), 'warc_not_response'],
    ['garbage', new TextEncoder().encode('hello world'), 'warc_invalid'],
    ['no WARC magic', new TextEncoder().encode('HTTP/1.1 200 OK\r\n\r\nbody'), 'warc_invalid'],
    ['broken gzip', new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3]), 'warc_invalid'],
    [
      'no HTTP head',
      new TextEncoder().encode('WARC/1.0\r\nWARC-Type: response\r\n\r\nno head'),
      'warc_invalid',
    ],
    [
      'no HTTP status line',
      new TextEncoder().encode('WARC/1.0\r\nWARC-Type: response\r\n\r\nHello\r\n\r\nbody'),
      'warc_invalid',
    ],
  ])('%s -> %s', (_, bytes, code) => {
    expect(codeOf(() => parseWarcRecord(bytes))).toBe(code)
  })

  test('a gzip member that inflates past the cap is invalid', () => {
    const big = gz(warcRecord({ body: 'x'.repeat(10_000) }))
    expect(codeOf(() => parseWarcRecord(big, 1_000))).toBe('warc_invalid')
  })
})

describe('decodeBody', () => {
  // A latin1 page shows which label was used: read as UTF-8, its last byte is broken.
  const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9]) // "cafe" with an acute e in latin1
  const utf8 = new TextEncoder().encode(`caf${String.fromCodePoint(0xe9)}`)
  const expected = `caf${String.fromCodePoint(0xe9)}`

  test('the HTTP header charset wins', () => {
    expect(decodeBody(latin, 'text/html; charset=ISO-8859-1', 'utf-8')).toBe(expected)
  })

  test('then a meta charset in the first 4 KB', () => {
    const meta = new TextEncoder().encode('<meta charset="iso-8859-1">')
    const body = new Uint8Array([...meta, ...latin])
    expect(decodeBody(body, 'text/html', null)).toBe(`<meta charset="iso-8859-1">${expected}`)
    const httpEquiv = new TextEncoder().encode(
      '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">',
    )
    expect(decodeBody(new Uint8Array([...httpEquiv, ...latin]), undefined, null)).toContain(
      expected,
    )
  })

  test('then the index hint, then UTF-8', () => {
    expect(decodeBody(latin, undefined, 'ISO-8859-1')).toBe(expected)
    expect(decodeBody(utf8, undefined, null)).toBe(expected)
  })

  test('an unknown label falls back to UTF-8', () => {
    expect(decodeBody(utf8, 'text/html; charset=x-made-up', null)).toBe(expected)
  })
})

describe('stripArchivedScripts', () => {
  test('removes scripts, keeps JSON-LD', () => {
    const html = [
      '<script>var token = "secret"</script>',
      '<SCRIPT src="a.js"></SCRIPT >',
      '<script type="text/javascript">\nx()\n</script>',
      '<script type="application/ld+json">{"@type":"Place"}</script>',
      '<p>kept</p>',
    ].join('')
    expect(stripArchivedScripts(html)).toBe(
      '<script type="application/ld+json">{"@type":"Place"}</script><p>kept</p>',
    )
  })
})
