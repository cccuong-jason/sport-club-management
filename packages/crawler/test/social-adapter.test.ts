import { describe, expect, test } from 'vitest'
import fc from 'fast-check'
import {
  addressHint,
  facebookAdapter,
  fakeBrowserDriver,
  rulesExtractor,
  socialDocumentToCandidates,
  textEvidenceHash,
  type SocialDocument,
  tiktokSourceAdapter,
  type Area,
  type Extractor,
  type SourceAdapter,
} from '../src'
import { byField, fixtureBrowser, storedOf, T0, TARGETS, testFetcher } from './social-helpers'

const now = () => T0
const area = (id: string) => ({ id }) as unknown as Area

async function crawl(
  adapter: SourceAdapter,
  platform: 'facebook' | 'tiktok',
  ref: string,
  driver = fixtureBrowser(),
) {
  const { fetcher } = testFetcher(platform, driver)
  const doc = await adapter.fetch(
    { source: adapter.kind, ref },
    { http: fetcher.httpFor(null), now },
  )
  const mapped = await adapter.map(storedOf(doc))
  return {
    doc,
    mapped: mapped!,
    json: JSON.parse(new TextDecoder().decode(doc.bytes)) as SocialDocument,
  }
}

const fb = facebookAdapter({ browser: true, targets: TARGETS, extractor: rulesExtractor() })
const tt = tiktokSourceAdapter({ browser: true, targets: TARGETS, extractor: rulesExtractor() })

describe('adapters', () => {
  test('availability and discovery per area', async () => {
    expect(fb.availability()).toEqual({ enabled: true })
    expect(
      facebookAdapter({ browser: false, targets: [], extractor: rulesExtractor() }).availability(),
    ).toEqual({
      enabled: false,
      code: 'source_not_configured',
    })
    const ctx = (id: string) => ({
      http: null as never,
      area: area(id),
      cell: null,
      keywords: [],
      now,
    })
    expect((await fb.discover(ctx('hcmc-district-7'))).refs).toEqual([
      {
        source: 'facebook_page',
        ref: 'thanh-dat:about',
        url: 'https://www.facebook.com/thanhdat.pitch/about',
      },
      {
        source: 'facebook_page',
        ref: 'thanh-dat:posts',
        url: 'https://www.facebook.com/thanhdat.pitch',
      },
    ])
    expect((await fb.discover(ctx('hcmc'))).refs.map((r) => r.ref)).toEqual(['saigon-rentals:feed'])
    expect((await tt.discover(ctx('hcmc'))).refs.map((r) => r.ref)).toEqual(['tt-search:search'])
  })

  test('a Page about tab: sanitised JSON snapshot, raw HTML related, venue candidate', async () => {
    const { doc, mapped, json } = await crawl(fb, 'facebook', 'thanh-dat:about')
    expect(doc).toMatchObject({
      source: 'facebook_page',
      sourceRef: 'https://www.facebook.com/thanhdat.pitch/about',
      kind: 'social-posts',
      contentType: 'application/json',
      httpStatus: 200,
      fetchedAt: T0.toISOString(),
    })
    expect(doc.related).toHaveLength(1)
    expect(doc.related![0]).toMatchObject({
      kind: 'social-raw',
      contentType: 'text/html',
      sourceRef: 'https://www.facebook.com/thanhdat.pitch/about#raw',
    })
    expect(json).toMatchObject({
      v: 1,
      platform: 'facebook',
      targetId: 'thanh-dat',
      view: 'about',
      extractor: 'rules-v2',
    })
    expect(mapped.candidates).toHaveLength(1)
    const [c] = mapped.candidates
    expect(byField(c!, 'phone')).toEqual(['+84901234567', '+84912345678'])
    expect(byField(c!, 'website')).toEqual(['https://www.facebook.com/thanhdat.pitch'])
    expect(byField(c!, 'address')).toEqual([expect.stringMatching(/^123 /)])
  })

  test('Page posts: price, closure notice, one candidate per post at the post time', async () => {
    const { mapped } = await crawl(fb, 'facebook', 'thanh-dat:posts')
    expect(mapped.candidates.map((c) => c.sourceRef)).toEqual([
      'https://www.facebook.com/thanhdat.pitch/posts/pfbid0abc123',
      'https://www.facebook.com/thanhdat.pitch/posts/pfbid0def456',
      'https://www.facebook.com/thanhdat.pitch/posts/987654321',
    ])
    const [price, closure, thanks] = mapped.candidates
    expect(byField(price!, 'price')).toHaveLength(1)
    expect(byField(price!, 'phone')).toEqual(['+84901234567'])
    expect(price!.observations[0]!.observedAt).toBe('2026-12-04T16:00:00.000Z')
    expect(byField(closure!, 'status')).toEqual(['temporarily_closed'])
    expect(byField(thanks!, 'phone')).toEqual([])
  })

  test('group feed: venue facts from posts, no phone of people looking for a game, opening news', async () => {
    const { mapped } = await crawl(fb, 'facebook', 'saigon-rentals:feed')
    expect(mapped.skipped).toEqual(['social_no_message', 'not_a_venue_page'])
    const phones = mapped.candidates.flatMap((c) => byField(c, 'phone'))
    expect(phones).toEqual(['+84903111222', '+84904222333', '+84906555666'])
    expect(phones).not.toContain('+84988777666')
    expect(mapped.candidates.flatMap((c) => byField(c, 'website'))).toEqual([])
    expect(mapped.candidates.map((c) => byField(c, 'status'))).toEqual([[], ['open'], ['closed']])
    // Each post's observations carry the hash of its text: copies of it are one witness.
    for (const c of mapped.candidates) {
      const hashes = new Set(c.observations.map((o) => o.evidenceHash))
      expect(hashes.size).toBe(1)
      expect([...hashes][0]).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(new Set(mapped.candidates.map((c) => c.observations[0]!.evidenceHash)).size).toBe(3)
  })

  test('TikTok profile and search', async () => {
    const profile = await crawl(tt, 'tiktok', 'phu-my:profile')
    expect(profile.doc.source).toBe('tiktok')
    expect(profile.mapped.candidates.map((c) => c.sourceRef)).toEqual([
      'https://www.tiktok.com/@sanbongphumy',
      'https://www.tiktok.com/@sanbongphumy/video/7300000000000000001',
      'https://www.tiktok.com/@sanbongphumy/video/7300000000000000002',
    ])
    expect(byField(profile.mapped.candidates[0]!, 'phone')).toEqual(['+84905333444'])
    expect(byField(profile.mapped.candidates[0]!, 'address')).toEqual([
      expect.stringMatching(/^12 /),
    ])
    const search = await crawl(tt, 'tiktok', 'tt-search:search')
    expect(search.mapped.candidates).toHaveLength(1)
    expect(byField(search.mapped.candidates[0]!, 'status')).toEqual(['open'])
  })

  test('refusals: no browser, unknown target or view, join wall', async () => {
    const off = facebookAdapter({ browser: false, targets: TARGETS, extractor: rulesExtractor() })
    const { fetcher } = testFetcher('facebook', fixtureBrowser())
    const ctx = { http: fetcher.httpFor(null), now }
    await expect(
      off.fetch({ source: 'facebook_page', ref: 'thanh-dat:about' }, ctx),
    ).rejects.toMatchObject({ code: 'source_not_configured' })
    await expect(
      fb.fetch({ source: 'facebook_page', ref: 'nope:about' }, ctx),
    ).rejects.toMatchObject({ code: 'social_unknown_target' })
    await expect(
      fb.fetch({ source: 'facebook_page', ref: 'thanh-dat:feed' }, ctx),
    ).rejects.toMatchObject({ code: 'social_unknown_target' })
    await expect(
      fb.fetch({ source: 'facebook_page', ref: 'phu-my:profile' }, ctx),
    ).rejects.toMatchObject({ code: 'social_unknown_target' })
    const wall = fixtureBrowser({
      'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL': {
        html: '<div role="main"><h1>Private group</h1><div role="button">Join group</div></div>',
      },
    })
    const w = testFetcher('facebook', wall)
    await expect(
      fb.fetch(
        { source: 'facebook_page', ref: 'saigon-rentals:feed' },
        { http: w.fetcher.httpFor(null), now },
      ),
    ).rejects.toMatchObject({ code: 'social_group_not_readable' })
  })

  test('the about tab asks for one scroll, feeds for the configured number', async () => {
    const tall = (url: string) => ({
      html: '<div role="feed"></div>',
      afterScroll: [
        '<div role="feed"></div>',
        '<div role="feed"></div>',
        '<div role="feed"></div>',
        '<div role="feed"></div>',
        '<div role="feed"></div>',
      ],
      finalUrl: url,
    })
    const driver = fakeBrowserDriver((u) => tall(u))
    const { fetcher } = testFetcher('facebook', driver)
    await fb.fetch(
      { source: 'facebook_page', ref: 'thanh-dat:about' },
      { http: fetcher.httpFor(null), now },
    )
    expect(driver.scrolls).toBe(1)
    await fb.fetch(
      { source: 'facebook_page', ref: 'thanh-dat:posts' },
      { http: fetcher.httpFor(null), now },
    )
    expect(driver.scrolls).toBe(1 + 4)
  })

  test('map: other documents and broken snapshots', async () => {
    const { doc } = await crawl(fb, 'facebook', 'thanh-dat:about')
    expect(fb.map({ ...storedOf(doc), meta: { ...storedOf(doc).meta, kind: 'html' } })).toEqual({
      candidates: [],
      followUps: [],
      skipped: ['unsupported_document'],
    })
    expect(
      socialDocumentToCandidates({ ...storedOf(doc), bytes: new TextEncoder().encode('{"v":2}') })
        .skipped,
    ).toEqual(['invalid_social_document'])
  })

  test('the extractor reads each item with the venue URL only for venue-owned items', async () => {
    const seen: { url: string | null; title: string | null }[] = []
    const spy: Extractor = {
      ...rulesExtractor(),
      async extract(input) {
        seen.push({ url: input.url, title: input.title })
        return rulesExtractor().extract(input)
      },
    }
    const a = facebookAdapter({ browser: true, targets: TARGETS, extractor: spy })
    await crawl(a, 'facebook', 'saigon-rentals:feed')
    expect(seen.every((s) => s.url === null)).toBe(true)
    await crawl(a, 'facebook', 'thanh-dat:about')
    expect(seen.at(-1)!.url).toBe('https://www.facebook.com/thanhdat.pitch')
  })
})

describe('addressHint', () => {
  test('a line with an address word and a number; the label is dropped', () => {
    expect(addressHint('hello\nduong 12 Alpha')).toBe('duong 12 Alpha')
    expect(addressHint('Dia chi: 45 Le Loi')).toBe('45 Le Loi')
    expect(addressHint('Note: quan 7, 12 Beta')).toBe('Note: quan 7, 12 Beta')
    expect(addressHint('- 9 Gamma, quan 1')).toBe('9 Gamma, quan 1')
    expect(addressHint('quan without number')).toBeNull()
    expect(addressHint(`quan 1 ${'x'.repeat(200)}`)).toBeNull()
    expect(addressHint('Dia chi: ---\n')).toBeNull()
  })
})

/*
 * Property: whatever names and profile links posters have, and however they mention people,
 * nothing of it reaches the stored snapshot or the candidates (Decree 13/2023 minimisation).
 */
describe('PII property', () => {
  const name = fc.stringMatching(/^[A-Z][a-z]{2,8} [A-Z][a-z]{2,8} [A-Z][a-z]{2,8}$/)
  const handle = fc.stringMatching(/^[a-z]{3,8}\.[a-z]{3,8}\.[0-9]{1,3}$/)
  const uid = fc.integer({ min: 100_000_000, max: 999_999_999_999 })
  const post = fc.record({
    poster: name,
    handle,
    uid,
    mentioned: name,
    mentionHandle: handle,
    commenter: name,
    body: fc.constantFrom('Price 300k/h', 'Hotline 0903 111 222', 'Open 6h-23h', ''),
  })
  const cp = (...c: number[]) => String.fromCodePoint(...c)
  const venueLine = `S${cp(0xe2)}n b${cp(0xf3)}ng Omega`

  test('posters, mentions and commenters never appear in snapshots or candidates', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(post, { minLength: 1, maxLength: 4 }), async (posts) => {
        const articles = posts
          .map(
            (p, i) => `<div role="article">
              <h3><a href="https://www.facebook.com/profile.php?id=${p.uid}">${p.poster}</a></h3>
              <img src="https://scontent.example/${p.handle}.jpg" alt="${p.poster}">
              <a href="https://www.facebook.com/groups/1234567890/posts/${9000 + i}">1h</a>
              <div data-ad-comet-preview="message"><div>${venueLine} ${p.body}
                <a href="https://www.facebook.com/${p.mentionHandle}">${p.mentioned}</a>
                https://www.facebook.com/${p.handle} @${p.handle}</div></div>
              <div role="article"><a href="https://www.facebook.com/${p.handle}">${p.commenter}</a> ${p.commenter} says 0988 777 666</div>
            </div>`,
          )
          .join('')
        const driver = fakeBrowserDriver(() => ({ html: `<div role="feed">${articles}</div>` }))
        const { doc, mapped } = await crawl(fb, 'facebook', 'saigon-rentals:feed', driver)
        const stored = new TextDecoder().decode(doc.bytes)
        const out = JSON.stringify(mapped.candidates)
        for (const p of posts) {
          for (const secret of [
            p.poster,
            p.mentioned,
            p.commenter,
            p.handle,
            p.mentionHandle,
            String(p.uid),
          ]) {
            if (stored.includes(secret) || out.includes(secret)) return false
          }
        }
        return !out.includes('+84988777666')
      }),
      { numRuns: 60 },
    )
  })
})

describe('textEvidenceHash (ADR 0040)', () => {
  test('case, accents and spacing do not change the hash; other words do', () => {
    const a = textEvidenceHash('Pitch CLOSED   from Monday')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(textEvidenceHash(' pitch closed from monday ')).toBe(a)
    expect(textEvidenceHash('pitch closed from\nmonday')).toBe(a)
    expect(textEvidenceHash('pitch open from monday')).not.toBe(a)
    // A Vietnamese letter with and without its marks (built from code points).
    const marked = `s${String.fromCodePoint(0x00e2)}n`
    expect(textEvidenceHash(marked)).toBe(textEvidenceHash('san'))
  })

  test('no text, no hash', () => {
    expect(textEvidenceHash('')).toBeNull()
    expect(textEvidenceHash('  \n ')).toBeNull()
  })

  test('property: copies that differ only in case and whitespace hash alike', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('pitch', 'closed', 'open', 'from', 'monday', '5'), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.array(fc.constantFrom(' ', '  ', '\n', '\t'), { minLength: 8, maxLength: 8 }),
        fc.boolean(),
        (words, gaps, upper) => {
          const plain = words.join(' ')
          const copy = words.map((w, i) => (upper ? w.toUpperCase() : w) + gaps[i]!).join('')
          expect(textEvidenceHash(copy)).toBe(textEvidenceHash(plain))
        },
      ),
    )
  })
})
