import { describe, expect, test } from 'vitest'
import { focusWindow, snapshotText } from '../src/llm/snapshot-text'

/* Snapshot text as the LLM judge sees it: page text only, personal data filtered, focused. */

const enc = (s: string) => new TextEncoder().encode(s)
const opts = { focus: ['Arena Delta'], maxChars: 400 }

describe('snapshotText', () => {
  test('HTML: title and visible text, no markup or scripts; profile links, handles and e-mail removed', () => {
    const html = `<html><head><title>Arena Delta</title><script>var secret = 1</script></head>
      <body><h1>Arena Delta</h1><p>Hotline 0907 654 321. Contact owner@example.com or
      <a href="https://www.facebook.com/profile.php?id=1234567">his profile</a>, @someone.</p></body></html>`
    const text = snapshotText(
      {
        kind: 'html',
        contentType: 'text/html; charset=utf-8',
        sourceRef: 'https://a.vn',
        bytes: enc(html),
      },
      opts,
    )!
    expect(text).toContain('Arena Delta')
    expect(text).toContain('Hotline 0907 654 321')
    expect(text).not.toContain('<p>')
    expect(text).not.toContain('secret')
    expect(text).not.toContain('owner@example.com')
    expect(text).not.toContain('profile.php?id=1234567')
    expect(text).not.toContain('@someone')
  })

  test('an OSM extract document is reduced to the one venue the observation came from', () => {
    const doc = {
      format: 'osm-extract-area-v1',
      venues: [
        {
          ref: 'way/1',
          name: 'Arena Delta',
          members: ['way/2', 'way/3'],
          pitchTypes: ['7'],
          tags: { leisure: 'pitch', phone: '0907654321', note: 'internal', source: 'survey' },
        },
        {
          ref: 'way/9',
          name: 'Other Place',
          members: [],
          pitchTypes: [],
          tags: { leisure: 'pitch' },
        },
      ],
    }
    const text = snapshotText(
      {
        kind: 'osm-extract',
        contentType: 'application/json',
        sourceRef: 'way/1',
        bytes: enc(JSON.stringify(doc)),
      },
      opts,
    )!
    expect(text.split('\n')).toEqual([
      'OpenStreetMap object way/1',
      'name=Arena Delta',
      'football pitches mapped: 2',
      'pitch sizes from tags: 7',
      'leisure=pitch',
      'phone=0907654321',
    ])
    expect(
      snapshotText(
        {
          kind: 'osm-extract',
          contentType: 'application/json',
          sourceRef: 'way/404',
          bytes: enc(JSON.stringify(doc)),
        },
        opts,
      ),
    ).toBeNull()
    expect(
      snapshotText(
        {
          kind: 'osm-extract',
          contentType: 'application/json',
          sourceRef: 'way/1',
          bytes: enc('{'),
        },
        opts,
      ),
    ).toBeNull()
    expect(
      snapshotText(
        {
          kind: 'osm-extract',
          contentType: 'application/json',
          sourceRef: 'way/1',
          bytes: enc('{}'),
        },
        opts,
      ),
    ).toBeNull()
  })

  test('an OSM venue without a name, members or sizes: only its tags', () => {
    const doc = { venues: [{ ref: 'node/5', name: null, members: [], pitchTypes: [] }] }
    const text = snapshotText(
      {
        kind: 'osm-extract',
        contentType: 'application/json',
        sourceRef: 'node/5',
        bytes: enc(JSON.stringify(doc)),
      },
      opts,
    )
    expect(text).toBe('OpenStreetMap object node/5')
    const bare = { elements: [{ type: 'node', id: 5 }] }
    expect(
      snapshotText(
        {
          kind: 'osm-overpass',
          contentType: 'application/json',
          sourceRef: 'osm:node/5',
          bytes: enc(JSON.stringify(bare)),
        },
        opts,
      ),
    ).toBe('OpenStreetMap object node/5')
  })

  test('HTML without a title; a page with no text', () => {
    expect(
      snapshotText(
        {
          kind: 'html',
          contentType: 'text/html',
          sourceRef: 'x',
          bytes: enc('<p>Arena Delta</p>'),
        },
        opts,
      ),
    ).toBe('Arena Delta')
    expect(
      snapshotText(
        {
          kind: 'html',
          contentType: 'application/xhtml+xml',
          sourceRef: 'x',
          bytes: enc('<p> </p>'),
        },
        opts,
      ),
    ).toBeNull()
  })

  test('an Overpass document is reduced to its element', () => {
    const doc = {
      elements: [
        { type: 'way', id: 7, tags: { name: 'Arena Delta', opening_hours: 'Mo-Su 05:00-23:00' } },
      ],
    }
    const text = snapshotText(
      {
        kind: 'osm-overpass',
        contentType: 'application/json',
        sourceRef: 'way/7',
        bytes: enc(JSON.stringify(doc)),
      },
      opts,
    )!
    expect(text).toBe(
      'OpenStreetMap object way/7\nname=Arena Delta\nopening_hours=Mo-Su 05:00-23:00',
    )
    expect(
      snapshotText(
        {
          kind: 'osm-overpass',
          contentType: 'application/json',
          sourceRef: 'node/1',
          bytes: enc(JSON.stringify(doc)),
        },
        opts,
      ),
    ).toBeNull()
    expect(
      snapshotText(
        {
          kind: 'osm-overpass',
          contentType: 'application/json',
          sourceRef: 'way/7',
          bytes: enc('{"x":1}'),
        },
        opts,
      ),
    ).toBeNull()
  })

  test('plain text passes; images and unknown types have no text', () => {
    expect(
      snapshotText(
        {
          kind: 'post',
          contentType: 'text/plain',
          sourceRef: 'x',
          bytes: enc('Arena Delta is open'),
        },
        opts,
      ),
    ).toBe('Arena Delta is open')
    expect(
      snapshotText(
        { kind: 'image', contentType: 'image/jpeg', sourceRef: 'x', bytes: enc('...') },
        opts,
      ),
    ).toBeNull()
    expect(
      snapshotText(
        {
          kind: 'places-details',
          contentType: 'application/json',
          sourceRef: 'x',
          bytes: enc('{}'),
        },
        opts,
      ),
    ).toBeNull()
    expect(
      snapshotText(
        { kind: 'post', contentType: 'text/plain', sourceRef: 'x', bytes: enc('   ') },
        opts,
      ),
    ).toBeNull()
  })

  test('a long listing page is cut around the venue', () => {
    const filler = 'Lorem ipsum dolor sit amet. '.repeat(100)
    const page = `${filler}Arena Delta: hotline 0907 654 321, 500k/h.${filler}`
    const text = snapshotText(
      { kind: 'post', contentType: 'text/plain', sourceRef: 'x', bytes: enc(page) },
      opts,
    )!
    expect(text.length).toBeLessThanOrEqual(400)
    expect(text).toContain('Arena Delta: hotline 0907 654 321')
  })
})

describe('focusWindow', () => {
  test('short text is unchanged; no match keeps the head; matching ignores case and diacritics', () => {
    expect(focusWindow('short', ['x'], 100)).toBe('short')
    const long = `${'a'.repeat(200)}ARENA Delta${'b'.repeat(200)}`
    expect(focusWindow(long, ['nothing'], 50)).toBe('a'.repeat(50))
    // Terms under three characters are ignored; the earliest match wins.
    const w = focusWindow(long, ['ab', 'delta', 'arena delta'], 60)
    expect(w).toContain('ARENA Delta')
    expect(w).toHaveLength(60)
    // Near the end the window ends at the text's end.
    const tail = `${'a'.repeat(200)}Arena Delta`
    expect(focusWindow(tail, ['Arena Delta'], 30).endsWith('Arena Delta')).toBe(true)
  })
})
