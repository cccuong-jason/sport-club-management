import { describe, expect, test } from 'vitest'
import { Area, gridCells, gridUnits, localityKey, localityUnits } from '../src/area'
import {
  absoluteUrl,
  attrOf,
  decodeEntities,
  detectPublishedAt,
  findPriceBoardImages,
  pageTitle,
  findElement,
  findElements,
  innerText,
  jsonLd,
  stripScripts,
} from '../src/html'
import { foldAligned } from '../src/text'
import { webPageAdapter } from '../src/sources/web-page'
import { fakeFetch, html, now, testHttp } from './helpers'

describe('findElements', () => {
  const page = `
    <div class="card big" id="item-1" data-kind="pitch"><div class="inner"><span>A</span></div></div>
    <!-- <div class="card" id="item-9">commented out</div> -->
    <div class="card" id="item-2" data-kind="shop"><img src="/a.jpg"><br/><div class="x"/></div>
    <section class="card" id="other">S</section>
    <div class="card" id="item-3">unclosed`

  test('by tag, by every class, by id string or pattern, by attribute presence or value', () => {
    expect(findElements(page, { tag: 'div', cls: 'card' })).toHaveLength(3)
    expect(findElements(page, { cls: ['card', 'big'] })).toHaveLength(1)
    expect(findElements(page, { cls: 'card', id: 'item-2' })).toHaveLength(1)
    expect(findElements(page, { id: /^item-\d$/ })).toHaveLength(3)
    expect(findElements(page, { attr: ['data-kind', null] })).toHaveLength(2)
    expect(findElements(page, { attr: ['data-kind', 'shop'] })).toHaveLength(1)
    expect(findElements(page, { attr: ['data-kind', /^pi/] })).toHaveLength(1)
    expect(findElements(page, { attr: ['data-missing', null] })).toHaveLength(0)
    expect(findElements(page, { tag: 'span', id: 'nope' })).toHaveLength(0)
  })

  test('nested same-name tags are counted; void and self-closing tags end at once; unclosed runs to the end', () => {
    const first = findElement(page, { id: 'item-1' })!
    expect(first.endsWith('</div></div>')).toBe(true)
    expect(innerText(first)).toBe('A')
    expect(findElements(page, { tag: 'img' })).toEqual(['<img src="/a.jpg">'])
    expect(findElement(page, { cls: 'x' })).toBe('<div class="x"/>')
    expect(findElement(page, { id: 'item-2' })!.endsWith('</div>')).toBe(true)
    expect(findElement(page, { id: 'item-3' })!.trim().endsWith('unclosed')).toBe(true)
    expect(findElement(page, { id: 'item-9' })).toBeNull()
  })

  test('attrOf reads the first tag; innerText of nothing is empty', () => {
    expect(attrOf('<a href="/x" title="T">y</a>', 'title')).toBe('T')
    expect(attrOf('plain text', 'href')).toBeNull()
    expect(attrOf(null, 'href')).toBeNull()
    expect(innerText(undefined)).toBe('')
  })
})

describe('jsonLd, scripts and URLs', () => {
  test('arrays and @graph are flattened; broken blocks and scalars are skipped', () => {
    const page = [
      `<script type="application/ld+json">[{"@type":"A"},{"@graph":[{"@type":"B"},{"@type":"C"}]}]</script>`,
      `<script type='application/ld+json'>{ broken</script>`,
      `<script type="application/ld+json">"just a string"</script>`,
      `<script type="text/javascript">{"@type":"D"}</script>`,
    ].join('\n')
    expect(jsonLd(page).map((o) => o['@type'])).toEqual(['A', 'B', 'C'])
  })

  test('stripScripts empties every script, inline or not, any case', () => {
    expect(
      stripScripts('<p>a</p><SCRIPT src="x"></SCRIPT><script>var s = "secret"</script >'),
    ).toBe('<p>a</p><script></script><script></script>')
  })

  test('absoluteUrl resolves, decodes entities and keeps only http(s)', () => {
    expect(absoluteUrl('/a?x=1&amp;y=2', 'https://site.vn/b/c')).toBe('https://site.vn/a?x=1&y=2')
    expect(absoluteUrl('javascript:void(0)', 'https://site.vn/')).toBeNull()
    expect(absoluteUrl('http://[bad', 'https://site.vn/')).toBeNull()
    expect(absoluteUrl('', 'https://site.vn/')).toBeNull()
    expect(absoluteUrl(null, 'https://site.vn/')).toBeNull()
  })
})

describe('foldAligned', () => {
  test('one folded character per code point, so offsets map back to the original', () => {
    const s = 'Qu\u1eadn 7, P.\u00a0T\u00e2n'
    const { chars, folded } = foldAligned(s)
    expect(folded).toHaveLength(chars.length)
    expect(folded).toBe('quan 7, p. tan')
    expect(chars.slice(folded.indexOf('tan')).join('')).toBe('T\u00e2n')
  })

  test('decomposed input is composed first; other whitespace becomes a space', () => {
    expect(foldAligned('a\u0300\tb').folded).toBe('a b')
    expect(foldAligned('\u0110\u00e0').folded).toBe('da')
  })
})

describe('work units', () => {
  const district = Area.parse({
    id: 'dist-7',
    name: 'District 7, Ho Chi Minh City',
    kind: 'district',
    province: 'ho-chi-minh-city',
    localities: ['Qu\u1eadn 7', 'qu\u1eadn 7'],
    bbox: { south: 10.7, west: 106.7, north: 10.72, east: 106.72 },
    cellSizeKm: 1,
    seeds: [],
  })

  test('a district area is its localities (de-duplicated); without any, its name', () => {
    expect(localityUnits(district).map((u) => u.key)).toEqual(['l:quan-7'])
    expect(localityUnits({ ...district, localities: [] }).map((u) => u.key)).toEqual([
      localityKey(district.name),
    ])
  })

  test('grid cells get stable keys by size and index; keep filters them', () => {
    const cells = gridCells(district)
    expect(cells.length).toBeGreaterThan(1)
    expect(cells.map((c) => c.key)).toEqual(cells.map((_, i) => `g1:${i}`))
    expect(gridCells(district, { cellSizeKm: 5 }).map((c) => c.key)).toEqual(['g5:0'])
    const kept = gridUnits(district, { keep: (b) => b.south < 10.705 })
    expect(kept.length).toBeLessThan(cells.length)
    expect(kept.every((u) => u.kind === 'grid' && u.cell.bbox.south < 10.705)).toBe(true)
  })
})

describe('web page adapter details', () => {
  const opts = { respectRobots: false, robotsAgent: 'x', maxImagesPerPage: 1, maxImageBytes: 10 }

  test('sends If-Modified-Since, reads text/plain without a date, keeps a custom id', async () => {
    const f = fakeFetch(
      () => new Response('San bong da 300k/h', { headers: { 'content-type': 'text/plain' } }),
    )
    const a = webPageAdapter(opts, 'web_custom')
    expect(a.id).toBe('web_custom')
    const doc = await a.fetch(
      { source: 'web_custom', ref: 'https://a.vn/p.txt' },
      {
        http: testHttp(f),
        now,
        conditional: { etag: null, lastModified: 'Sat, 05 Dec 2026 00:00:00 GMT' },
      },
    )
    expect(new Headers(f.calls[0]!.init!.headers).get('if-modified-since')).toBe(
      'Sat, 05 Dec 2026 00:00:00 GMT',
    )
    expect(new Headers(f.calls[0]!.init!.headers).get('if-none-match')).toBeNull()
    expect(doc).toMatchObject({
      contentType: 'text/plain',
      publishedAt: null,
      validators: { etag: null, lastModified: null },
    })
  })

  test('images that are not images, or too big, are left out; a lost image does not fail the page', async () => {
    const page = '<html><body><h1>San bong</h1><img src="/a.jpg"><img src="/b.jpg"></body></html>'
    const f = fakeFetch((url) => {
      if (url.endsWith('/a.jpg'))
        return new Response('<html>', { headers: { 'content-type': 'text/html' } })
      if (url.endsWith('/b.jpg')) return new Response('', { status: 404 })
      return html(page)
    })
    const doc = await webPageAdapter({ ...opts, maxImagesPerPage: 2 }).fetch(
      { source: 'web_page', ref: 'https://a.vn/' },
      { http: testHttp(f), now },
    )
    expect(doc.related ?? []).toEqual([])
  })
})

describe('foldAligned slots', () => {
  test('a lone combining mark keeps a space slot; other characters keep theirs', () => {
    const { chars, folded } = foldAligned('́xﬁ')
    expect(chars).toHaveLength(3)
    expect(folded).toBe(' x\ufb01')
  })
})

describe('price board images', () => {
  const opts = { respectRobots: false, robotsAgent: 'x', maxImagesPerPage: 3, maxImageBytes: 1000 }
  const page =
    '<html><body><h1>San bong</h1><img src="/bang-gia-1.jpg"><img src="/bang-gia-2.jpg"><img src="/bang-gia-3.jpg"></body></html>'

  test('keeps real images, skips non-images and lost ones', async () => {
    const f = fakeFetch((url) => {
      if (url.endsWith('-1.jpg'))
        return new Response(new Uint8Array([0xff, 0xd8]), {
          headers: { 'content-type': 'image/jpeg' },
        })
      if (url.endsWith('-2.jpg'))
        return new Response('<html>', { headers: { 'content-type': 'text/html' } })
      if (url.endsWith('-3.jpg')) return new Response('', { status: 404 })
      return html(page)
    })
    const doc = await webPageAdapter(opts).fetch(
      { source: 'web_page', ref: 'https://a.vn/' },
      { http: testHttp(f), now },
    )
    expect(doc.related!.map((r) => r.url)).toEqual(['https://a.vn/bang-gia-1.jpg'])
  })

  test('a busy image host fails the page so the queue retries it', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('.jpg') ? new Response('', { status: 503 }) : html(page),
    )
    await expect(
      webPageAdapter(opts).fetch(
        { source: 'web_page', ref: 'https://a.vn/' },
        { http: testHttp(f), now },
      ),
    ).rejects.toMatchObject({ code: 'upstream_busy' })
  })
})

describe('page text helpers', () => {
  test.each([
    ['&#x41;&#X42;&#67;', 'ABC'],
    ['&#0; &#x110000;', '&#0; &#x110000;'],
    // Non-breaking spaces become plain spaces; unknown names stay as written.
    ['&AMP; &nbsp;&unknown;', '&  &unknown;'],
  ])('decodeEntities(%j)', (input, expected) => {
    expect(decodeEntities(input)).toBe(expected)
  })

  test('page titles: og meta in any quoting, then <title>, else null', () => {
    expect(pageTitle(`<meta property='og:title' content='San A'>`)).toBe('San A')
    expect(pageTitle('<meta name=og:site_name content=SiteB>')).toBe('SiteB')
    expect(pageTitle('<meta itemprop="og:title" content="  "><title> T &amp; U </title>')).toBe(
      'T & U',
    )
    expect(pageTitle('<title>   </title>')).toBeNull()
    expect(pageTitle('<p>none</p>')).toBeNull()
  })

  test('published dates: meta, JSON-LD, <time>; implausible ones are ignored', () => {
    expect(detectPublishedAt('<meta property="article:published_time" content="2025-03-01">')).toBe(
      '2025-03-01T00:00:00.000Z',
    )
    expect(detectPublishedAt('{"datePublished": "2024-05-06T07:00:00Z"}')).toBe(
      '2024-05-06T07:00:00.000Z',
    )
    expect(detectPublishedAt('<time datetime="2023-01-02">x</time>')).toBe(
      '2023-01-02T00:00:00.000Z',
    )
    expect(detectPublishedAt('<meta name="date" content="1999-12-31">')).toBeNull()
    expect(detectPublishedAt('<meta name="date" content="2999-01-01">')).toBeNull()
    expect(detectPublishedAt('<meta name="date" content="soon">')).toBeNull()
    expect(detectPublishedAt('<p>undated</p>')).toBeNull()
  })

  test('price board images: lazy src, no data URIs, no bad URLs, unique, limited', () => {
    const page = [
      '<img data-src="/a/bang-gia-1.jpg">',
      '<img src="data:image/png;base64,AAAA" alt="bang gia">',
      '<img src="http://[bad/bang-gia.jpg">',
      '<img src="/a/bang-gia-1.jpg">',
      '<img src="/b/x.jpg" title="Price list">',
      '<img src="/c/logo.png">',
      '<img src="/d/gia-san.jpg">',
    ].join('')
    expect(findPriceBoardImages(page, 'https://san.example.vn/p', 5)).toEqual([
      'https://san.example.vn/a/bang-gia-1.jpg',
      'https://san.example.vn/b/x.jpg',
      'https://san.example.vn/d/gia-san.jpg',
    ])
    expect(findPriceBoardImages(page, 'https://san.example.vn/p', 1)).toHaveLength(1)
  })
})
