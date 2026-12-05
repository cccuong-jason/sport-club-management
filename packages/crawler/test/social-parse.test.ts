import { describe, expect, test } from 'vitest'
import { parseFacebook, parseTiktok } from '../src'
import { fixture } from './helpers'

/* Synthetic people in the fixtures; none of them may appear in parsed items. */
const cp = (...c: number[]) => String.fromCodePoint(...c)
const PEOPLE = [
  'Synthetic Viewer Account',
  'Hoa Mai',
  `Nguy${cp(0x1ec5)}n V${cp(0x103)}n B${cp(0xec)}nh`,
  `Tr${cp(0x1ea7)}n Th${cp(0x1ecb)} C${cp(0xfa)}c`,
  `L${cp(0xea)} V${cp(0x103)}n D${cp(0x169)}ng`,
  `Ph${cp(0x1ea1)}m Th${cp(0x1ecb)} Em`,
  `Ho${cp(0xe0)}ng V${cp(0x103)}n Ph${cp(0xfa)}c`,
  `V${cp(0x169)} Th${cp(0x1ecb)} Giang`,
  `Ph${cp(0x1ea1)}m Minh ${cp(0x110)}${cp(0x1ee9)}c`,
  `Ng${cp(0xf4)} Th${cp(0x1ecb)} Kim`,
]
const PROFILE_BITS = [
  'profile.php',
  '100001234567',
  'tran.thi.cuc.9',
  'hoang.van.phuc.77',
  '/user/',
  'pham.minh.duc',
  'le.van.dung',
  'ngo.thi.kim',
  'avatar',
  'phumy.fc',
]
const noPeople = (value: unknown) => {
  const s = JSON.stringify(value)
  for (const p of [...PEOPLE, ...PROFILE_BITS]) expect(s).not.toContain(p)
}

const page = { kind: 'fb_page' as const, ref: 'thanhdat.pitch' }
const group = { kind: 'fb_group' as const, ref: '1234567890' }

describe('facebook pages', () => {
  test('about tab: one venue-owned item with the main text only', () => {
    const p = parseFacebook(fixture('social/fb-page-about.html'), page, 'about')
    expect(p.pageName).toMatch(/Th.nh /)
    expect(p.items).toHaveLength(1)
    const [item] = p.items
    expect(item).toMatchObject({
      ref: 'https://www.facebook.com/thanhdat.pitch/about',
      kind: 'page_about',
      venueOwned: true,
      venueUrl: 'https://www.facebook.com/thanhdat.pitch',
      publishedAt: null,
    })
    expect(item!.text).toContain('0901 234 567')
    expect(item!.text.split('\n').length).toBeGreaterThan(5)
    noPeople(p)
  })

  test('timeline: top-level posts with canonical refs and times; comments and mentions dropped', () => {
    const p = parseFacebook(fixture('social/fb-page-posts.html'), page, 'posts')
    expect(p.items.map((i) => [i.ref, i.publishedAt])).toEqual([
      ['https://www.facebook.com/thanhdat.pitch/posts/pfbid0abc123', '2026-12-04T16:00:00.000Z'],
      ['https://www.facebook.com/thanhdat.pitch/posts/pfbid0def456', '2026-12-03T12:13:20.000Z'],
      ['https://www.facebook.com/thanhdat.pitch/posts/987654321', null],
    ])
    expect(p.items.every((i) => i.kind === 'page_post' && i.venueOwned)).toBe(true)
    expect(p.items[0]!.text).not.toContain('0987 654 321') // a commenter's number
    expect(p.items[2]!.text).toContain('#sanbong')
    noPeople(p)
  })

  test('group feed: posts by anyone, names from the text, nothing about the posters', () => {
    const p = parseFacebook(fixture('social/fb-group-feed.html'), group, 'feed')
    expect(p.pageName).toBeNull()
    expect(p.readable).toBe(true)
    expect(p.skipped).toEqual(['social_no_message'])
    expect(p.items.map((i) => i.ref)).toEqual([
      'https://www.facebook.com/groups/1234567890/posts/5550001',
      'https://www.facebook.com/groups/1234567890/posts/5550002',
      'https://www.facebook.com/groups/1234567890/posts/5550003',
      expect.stringMatching(
        /^https:\/\/www\.facebook\.com\/groups\/1234567890\/posts\/h[0-9a-f]{16}$/,
      ),
    ])
    expect(p.items.map((i) => i.title === null)).toEqual([false, true, false, false])
    expect(p.items.every((i) => !i.venueOwned && i.venueUrl === null)).toBe(true)
    expect(p.items[0]!.publishedAt).toBe('2026-12-01T03:00:00.000Z')
    noPeople(p)
  })

  test('a group behind a join wall is not readable', () => {
    const p = parseFacebook(fixture('social/fb-group-joinwall.html'), group, 'feed')
    expect(p).toMatchObject({ readable: false, items: [] })
  })

  test('edge cases: empty pages, h1 fallback, empty messages, bad times, story links', () => {
    expect(parseFacebook('<html><body></body></html>', page, 'about')).toMatchObject({
      pageName: null,
      items: [],
      skipped: ['social_parse_empty'],
    })
    expect(
      parseFacebook('<h1>Alpha Pitch</h1><div role="main">Hi</div>', page, 'about').pageName,
    ).toBe('Alpha Pitch')
    expect(parseFacebook('<div role="feed"></div>', page, 'posts').skipped).toEqual([
      'social_parse_empty',
    ])
    const html = `<div role="feed">
      <div role="article"><div data-ad-preview="message"> </div></div>
      <div role="article"><abbr data-utime="12"></abbr><time datetime="nonsense"></time>
        <a href="/story.php?story_fbid=55555&id=1">x</a><div data-ad-preview="message">Price 300k</div></div>
    </div>`
    const p = parseFacebook(html, page, 'posts')
    expect(p.skipped).toEqual(['social_no_message'])
    expect(p.items).toMatchObject([
      { ref: 'https://www.facebook.com/thanhdat.pitch/posts/55555', publishedAt: null },
    ])
    expect(
      parseFacebook('<meta property="og:title" content=" | Facebook"><h1>X</h1>', page, 'posts')
        .pageName,
    ).toBeNull()
  })
})

describe('tiktok pages', () => {
  test('profile: the bio and the videos of the configured account; comments never read', () => {
    const p = parseTiktok(fixture('social/tiktok-profile.html'), {
      kind: 'tiktok_profile',
      ref: 'sanbongphumy',
    })
    expect(p.items.map((i) => [i.kind, i.ref, i.publishedAt])).toEqual([
      ['tiktok_profile', 'https://www.tiktok.com/@sanbongphumy', null],
      [
        'tiktok_video',
        'https://www.tiktok.com/@sanbongphumy/video/7300000000000000001',
        '2026-12-02T08:26:40.000Z',
      ],
      [
        'tiktok_video',
        'https://www.tiktok.com/@sanbongphumy/video/7300000000000000002',
        '2026-12-01T04:40:00.000Z',
      ],
    ])
    expect(p.items[0]!.text).toContain('0905 333 444') // the full bio, not an item author's copy
    expect(p.items[1]!.text).toContain('450k') // on-screen sticker text
    noPeople(p)
  })

  test('search: only venue accounts; private people and unknown authors dropped', () => {
    const p = parseTiktok(fixture('social/tiktok-search.html'), { kind: 'tiktok_search', ref: 'x' })
    expect(p.items.map((i) => i.ref)).toEqual([
      'https://www.tiktok.com/@sanbonghoanggia/video/7310000000000000001',
    ])
    expect(p.skipped).toEqual(['social_not_venue_account', 'social_not_venue_account'])
    noPeople(p)
  })

  test('edge cases: no page data, invalid JSON, private venue, empty captions, odd values', () => {
    expect(parseTiktok('<html></html>', { kind: 'tiktok_search', ref: 'x' }).skipped).toEqual([
      'social_parse_empty',
    ])
    expect(
      parseTiktok('<script id="SIGI_STATE">{bad</script>', { kind: 'tiktok_search', ref: 'x' })
        .skipped,
    ).toEqual(['social_page_data_invalid', 'social_parse_empty'])
    const data = {
      a: {
        uniqueId: 'sanbong.private',
        nickname: 'P',
        signature: 'Hotline 0903 111 222',
        privateAccount: true,
      },
      items: [
        { id: '7400000000000000001', desc: 'x', author: 'sanbong.private' },
        {
          id: '7400000000000000002',
          desc: '   ',
          author: { uniqueId: 'sanbong.ok', nickname: 'OK' },
          createTime: 5,
        },
        { id: 'not-digits', desc: 'x', author: 'sanbong.ok' },
        { id: '7400000000000000003', desc: 'x', author: { uniqueId: 'bad handle!' } },
        {
          id: '7400000000000000004',
          desc: 'Price 300k',
          author: { uniqueId: 'sanbong.ok' },
          stickersOnItem: [{ stickerText: 'no' }, null],
        },
      ],
    }
    const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(data)}</script>`
    const p = parseTiktok(html, { kind: 'tiktok_search', ref: 'x' })
    expect(p.items.map((i) => [i.ref, i.publishedAt, i.text])).toEqual([
      ['https://www.tiktok.com/@sanbong.ok/video/7400000000000000004', null, 'Price 300k'],
    ])
    expect(p.skipped).toEqual(['social_not_venue_account', 'social_no_message'])
    const owner = parseTiktok(html, { kind: 'tiktok_profile', ref: 'sanbong.private' })
    expect(owner.items).toEqual([])
  })
})
