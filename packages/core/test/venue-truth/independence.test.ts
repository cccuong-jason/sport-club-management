import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { PriceValue, SourceKind } from '@scm/contract'
import {
  groupIndependent,
  scoreField,
  socialTarget,
  sourceFamily,
  type ScoredObservation,
} from '../../src/venue-truth/domain'

/*
 * Independent witnesses on social platforms: every Facebook Page or group and every TikTok
 * account is its own witness (platform + target id), whatever post, photo or view the URL
 * points at and whichever source kind carried it.
 */

describe('socialTarget', () => {
  test.each([
    // Groups: numeric id or vanity name, any post or view inside.
    ['https://www.facebook.com/groups/123456789/posts/987654321', 'facebook:group:123456789'],
    ['https://m.facebook.com/groups/123456789/permalink/1', 'facebook:group:123456789'],
    ['https://web.facebook.com/groups/SanBongQ7/', 'facebook:group:sanbongq7'],
    [
      'https://facebook.com/groups/san.bong-q7?sorting_setting=CHRONOLOGICAL',
      'facebook:group:san.bong-q7',
    ],
    // Pages: vanity name, about, posts, photos of a page.
    ['https://www.facebook.com/SanBongA/posts/pfbid02abc', 'facebook:page:sanbonga'],
    ['https://www.facebook.com/sanbonga/about', 'facebook:page:sanbonga'],
    ['https://mobile.facebook.com/sanbonga', 'facebook:page:sanbonga'],
    ['http://vi-vn.facebook.com/sanbonga/photos/1', 'facebook:page:sanbonga'],
    // Numeric page ids in query strings and people/p/pg paths.
    ['https://www.facebook.com/profile.php?id=100064123456789', 'facebook:page:100064123456789'],
    [
      'https://www.facebook.com/permalink.php?story_fbid=1&id=100064123456789',
      'facebook:page:100064123456789',
    ],
    ['https://www.facebook.com/story.php?story_fbid=1&id=4242', 'facebook:page:4242'],
    [
      'https://www.facebook.com/people/San-Bong-A/100064123456789/',
      'facebook:page:100064123456789',
    ],
    ['https://www.facebook.com/p/San-Bong-A-100064123456789/', 'facebook:page:100064123456789'],
    ['https://www.facebook.com/p/sanbonga/', 'facebook:page:sanbonga'],
    ['https://www.facebook.com/pg/sanbonga/about/', 'facebook:page:sanbonga'],
    ['https://fb.com/sanbonga', 'facebook:page:sanbonga'],
    // Facebook URLs without a target: the platform alone.
    ['https://www.facebook.com/', 'facebook:other'],
    ['https://www.facebook.com/watch/?v=1', 'facebook:other'],
    ['https://www.facebook.com/share/p/abc/', 'facebook:other'],
    ['https://www.facebook.com/photo/?fbid=1', 'facebook:other'],
    ['https://www.facebook.com/profile.php', 'facebook:other'],
    ['https://www.facebook.com/profile.php?id=abc', 'facebook:other'],
    ['https://www.facebook.com/groups/', 'facebook:other'],
    ['https://www.facebook.com/people/San-Bong-A/', 'facebook:other'],
    ['https://www.facebook.com/p/', 'facebook:other'],
    ['https://www.facebook.com/home.php', 'facebook:other'],
    ['https://www.facebook.com/%E0%A4%A', 'facebook:other'],
    // TikTok accounts.
    ['https://www.tiktok.com/@san.bong_a/video/7300000000000000000', 'tiktok:profile:san.bong_a'],
    ['https://tiktok.com/@SanBongA', 'tiktok:profile:sanbonga'],
    ['https://m.tiktok.com/@sanbonga/', 'tiktok:profile:sanbonga'],
    ['https://www.tiktok.com/search?q=san%20bong', 'tiktok:other'],
    ['https://www.tiktok.com/@a', 'tiktok:other'],
    ['https://vt.tiktok.com/ZSabc/', 'tiktok:other'],
    // Other hosts and non-URLs.
    ['https://thegioithethao.vn/san-a-f-1', null],
    ['https://notfacebook.com/groups/1', null],
    ['ftp://facebook.com/groups/1', null],
    ['ChIJ123', null],
    ['http://[bad', null],
  ])('%s -> %s', (ref, expected) => {
    expect(socialTarget(ref)).toBe(expected)
  })
})

describe('sourceFamily on social references', () => {
  test('two Facebook groups are two families (they used to collapse into "groups")', () => {
    const a = sourceFamily('facebook_page', 'https://www.facebook.com/groups/111/posts/1')
    const b = sourceFamily('facebook_page', 'https://www.facebook.com/groups/222/posts/1')
    expect(a).toBe('facebook:group:111')
    expect(b).toBe('facebook:group:222')
    expect(a).not.toBe(b)
  })
  test('a group and a Page with the same name are two families', () => {
    expect(sourceFamily('facebook_page', 'https://www.facebook.com/groups/sana/posts/1')).not.toBe(
      sourceFamily('facebook_page', 'https://www.facebook.com/sana/posts/1'),
    )
  })
  test('the same Page through another source kind is the same witness', () => {
    expect(sourceFamily('web_page', 'https://www.facebook.com/sana/about')).toBe(
      sourceFamily('facebook_page', 'https://m.facebook.com/SanA/posts/9'),
    )
  })
  test('a player is a family of their own, whatever the URL', () => {
    expect(sourceFamily('player_report', 'https://www.facebook.com/groups/1', 'u1')).toBe(
      'player_report:user:u1',
    )
  })
  test('other references keep their host or ref family', () => {
    expect(sourceFamily('web_page', ' https://www.san.vn/a ')).toBe('web_page:san.vn')
    expect(sourceFamily('osm', 'node/1')).toBe('osm:node/1')
  })
})

const slug = fc.stringMatching(/^[a-z0-9][a-z0-9.]{1,20}$/).filter((s) => !s.includes('..'))
const postId = fc.bigInt({ min: 10_000n, max: 10n ** 18n }).map(String)

describe('properties', () => {
  test('posts of one group are one family; two groups never share one', () => {
    fc.assert(
      fc.property(slug, slug, postId, postId, (g1, g2, p1, p2) => {
        const f = (g: string, p: string) =>
          sourceFamily('facebook_page', `https://www.facebook.com/groups/${g}/posts/${p}`)
        expect(f(g1, p1)).toBe(f(g1, p2))
        if (g1 !== g2) expect(f(g1, p1)).not.toBe(f(g2, p2))
      }),
    )
  })
  test('pages: case and host variants are one family; two pages never share one', () => {
    const hosts = fc.constantFrom('www.', 'm.', 'web.', 'mobile.', '')
    const reserved = new Set(['groups', 'pg', 'p', 'people', 'watch', 'share', 'photo', 'photos'])
    const page = slug.filter((s) => !reserved.has(s) && !s.includes('.php'))
    fc.assert(
      fc.property(page, page, hosts, hosts, postId, (a, b, h1, h2, p) => {
        const fa = sourceFamily('facebook_page', `https://${h1}facebook.com/${a}/posts/${p}`)
        const fa2 = sourceFamily('facebook_page', `https://${h2}facebook.com/${a.toUpperCase()}`)
        expect(fa).toBe(`facebook:page:${a}`)
        expect(fa2).toBe(fa)
        if (a !== b)
          expect(sourceFamily('facebook_page', `https://${h1}facebook.com/${b}`)).not.toBe(fa)
      }),
    )
  })
  test('TikTok: videos of one account are one family', () => {
    const handle = fc.stringMatching(/^[a-z0-9_]{2,24}$/)
    fc.assert(
      fc.property(handle, handle, postId, postId, (a, b, v1, v2) => {
        const f = (h: string, v: string) =>
          sourceFamily('tiktok', `https://www.tiktok.com/@${h}/video/${v}`)
        expect(f(a, v1)).toBe(f(a, v2))
        if (a !== b) expect(f(a, v1)).not.toBe(f(b, v2))
      }),
    )
  })
  test('socialTarget never throws', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const t = socialTarget(s)
        expect(t === null || /^(facebook|tiktok):/.test(t)).toBe(true)
      }),
    )
  })
})

const NOW = new Date('2026-12-01T00:00:00Z')
const price: PriceValue = {
  pitchType: '7',
  dayType: 'weekday',
  from: '17:00',
  to: '22:00',
  amountVnd: 300_000,
  unit: 'hour',
}
const obs = (source: SourceKind, sourceRef: string): ScoredObservation => ({
  field: 'price',
  value: price,
  observedAt: NOW,
  source,
  sourceRef,
})

describe('scoring with social witnesses', () => {
  test('two groups agreeing are two supporting sources; two posts of one group are one', () => {
    const twoGroups = scoreField(
      [
        obs('facebook_page', 'https://www.facebook.com/groups/111/posts/1'),
        obs('facebook_page', 'https://www.facebook.com/groups/222/posts/2'),
      ],
      NOW,
    )
    const oneGroup = scoreField(
      [
        obs('facebook_page', 'https://www.facebook.com/groups/111/posts/1'),
        obs('facebook_page', 'https://www.facebook.com/groups/111/posts/2'),
      ],
      NOW,
    )
    expect(twoGroups!.supportingSources).toBe(2)
    expect(oneGroup!.supportingSources).toBe(1)
    expect(twoGroups!.confidence).toBeGreaterThan(oneGroup!.confidence)
  })
  test('copied text still collapses two groups into one witness', () => {
    const groups = groupIndependent([
      {
        source: 'facebook_page',
        sourceRef: 'https://www.facebook.com/groups/111/posts/1',
        evidenceHash: 'same-text',
      },
      {
        source: 'facebook_page',
        sourceRef: 'https://www.facebook.com/groups/222/posts/2',
        evidenceHash: 'same-text',
      },
    ])
    expect(groups).toEqual([[0, 1]])
  })
})
