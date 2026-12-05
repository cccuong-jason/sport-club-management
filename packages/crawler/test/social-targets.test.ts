import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  loadSocialTargets,
  parseSocialTargets,
  revisitMs,
  SocialConfigError,
  targetViews,
} from '../src'
import { AREAS, TARGETS } from './social-helpers'

const ok = { id: 'a', kind: 'fb_page', ref: 'alpha.pitch', areaId: 'hcmc' }
const code = (f: () => unknown) => {
  try {
    f()
  } catch (e) {
    return e instanceof SocialConfigError ? e.message : 'other'
  }
  return 'none'
}

describe('social targets', () => {
  test('platform from kind, defaults, @ stripped from TikTok handles', () => {
    expect(TARGETS.map((t) => [t.id, t.platform, t.ref, t.enabled])).toEqual([
      ['thanh-dat', 'facebook', 'thanhdat.pitch', true],
      ['saigon-rentals', 'facebook', '1234567890', true],
      ['phu-my', 'tiktok', 'sanbongphumy', true],
      ['tt-search', 'tiktok', 'san bong quan 7', true],
    ])
  })

  test('views per kind', () => {
    expect(TARGETS.map((t) => targetViews(t))).toEqual([
      [
        { view: 'about', url: 'https://www.facebook.com/thanhdat.pitch/about' },
        { view: 'posts', url: 'https://www.facebook.com/thanhdat.pitch' },
      ],
      [
        {
          view: 'feed',
          url: 'https://www.facebook.com/groups/1234567890?sorting_setting=CHRONOLOGICAL',
        },
      ],
      [{ view: 'profile', url: 'https://www.tiktok.com/@sanbongphumy' }],
      [{ view: 'search', url: 'https://www.tiktok.com/search?q=san%20bong%20quan%207' }],
    ])
  })

  test('revisit interval: per kind or the target own', () => {
    expect(TARGETS.map(revisitMs)).toEqual([72, 24, 168, 168].map((h) => h * 3_600_000))
    const [t] = parseSocialTargets({ targets: [{ ...ok, revisitHours: 12 }] }, AREAS)
    expect(revisitMs(t!)).toBe(12 * 3_600_000)
  })

  test.each([
    [{ targets: [{ ...ok, id: 'Bad Id' }] }, 'social_targets_invalid: targets.0.id'],
    [{ targets: [{ ...ok, kind: 'instagram' }] }, 'social_targets_invalid: targets.0.kind'],
    [{ targets: [{ ...ok, ref: 'has space' }] }, 'social_targets_invalid: targets.0.ref'],
    [
      { targets: [{ ...ok, kind: 'tiktok_profile', ref: '@way-too-long-handle-for-tiktok' }] },
      'social_targets_invalid: targets.0.ref',
    ],
    [
      { targets: [{ ...ok, kind: 'tiktok_search', ref: 'a\nb' }] },
      'social_targets_invalid: targets.0.ref',
    ],
    [{ targets: [{ ...ok, revisitHours: 1 }] }, 'social_targets_invalid: targets.0.revisitHours'],
    [{ targets: [ok, ok] }, 'social_targets_invalid: targets.1.id'],
    [{ targets: [{ ...ok, areaId: 'atlantis' }] }, 'social_targets_invalid: targets.0.areaId'],
    [{ nope: [] }, 'social_targets_invalid: targets'],
  ])('refuses %j', (raw, message) => {
    expect(code(() => parseSocialTargets(raw, AREAS))).toBe(message)
  })

  test('loads the shipped empty registry, a file, and refuses unreadable files', () => {
    expect(loadSocialTargets(undefined, AREAS)).toEqual([])
    const dir = mkdtempSync(join(tmpdir(), 'social-targets-'))
    const file = join(dir, 't.json')
    writeFileSync(file, JSON.stringify({ targets: [ok] }))
    expect(loadSocialTargets(file, AREAS)).toHaveLength(1)
    writeFileSync(file, '{not json')
    expect(code(() => loadSocialTargets(file, AREAS))).toBe('social_targets_unreadable')
    expect(code(() => loadSocialTargets(join(dir, 'missing.json'), AREAS))).toBe(
      'social_targets_unreadable',
    )
  })
})
