import { describe, expect, test } from 'vitest'
import { detectStop, isSocialStop, SocialStopError } from '../src'
import { fixture } from './helpers'

const page = (
  html: string,
  url = 'https://www.facebook.com/thanhdat.pitch',
  status: number | null = 200,
) => ({
  status,
  url,
  html,
})
const ordinary = '<html><body><div role="main">Pitch prices</div></body></html>'

describe('facebook stop pages', () => {
  test('ordinary pages and the fixtures of real content are not stops', () => {
    expect(detectStop('facebook', page(ordinary))).toBeNull()
    for (const f of [
      'fb-page-about.html',
      'fb-page-posts.html',
      'fb-group-feed.html',
      'fb-group-joinwall.html',
    ]) {
      expect(detectStop('facebook', page(fixture(`social/${f}`)))).toBeNull()
    }
  })

  test('a redirect to a checkpoint', () => {
    const url = 'https://www.facebook.com/checkpoint/1501092823525282/?next=x'
    expect(detectStop('facebook', page(ordinary, url))).toBe('checkpoint')
  })

  test('a checkpoint text without the URL (localised)', () => {
    expect(detectStop('facebook', page(fixture('social/fb-checkpoint.html')))).toBe('checkpoint')
    expect(detectStop('facebook', page('<p>Your account has been locked</p>'))).toBe('checkpoint')
  })

  test('login walls: redirect to /login, login.php, two-step verification, a password form', () => {
    for (const url of [
      'https://www.facebook.com/login/?next=%2Fgroups%2F1',
      'https://m.facebook.com/login.php?skip_api_login=1',
      'https://www.facebook.com/two_step_verification/two_factor/',
      'https://www.facebook.com/recover/initiate/',
    ]) {
      expect(detectStop('facebook', page(ordinary, url))).toBe('login_wall')
    }
    expect(detectStop('facebook', page(fixture('social/fb-login.html')))).toBe('login_wall')
  })

  test('captcha widgets', () => {
    expect(detectStop('facebook', page(fixture('social/fb-captcha.html')))).toBe('captcha')
    expect(
      detectStop(
        'facebook',
        page(
          '<iframe src="https://www.facebook.com/captcha/x"></iframe>',
          'https://www.facebook.com/captcha/tfbimage',
        ),
      ),
    ).toBe('captcha')
    expect(detectStop('facebook', page('<div id="captcha"></div>'))).toBe('captcha')
  })

  test('rate limits: HTTP 429 and "temporarily blocked" pages (English and Vietnamese)', () => {
    expect(detectStop('facebook', page(ordinary, undefined, 429))).toBe('rate_limited')
    expect(detectStop('facebook', page(fixture('social/fb-blocked.html')))).toBe('rate_limited')
    expect(detectStop('facebook', page("<h2>You're Temporarily Blocked</h2>"))).toBe('rate_limited')
  })

  test('the most specific signal wins: a checkpoint URL over a login form', () => {
    const url = 'https://www.facebook.com/checkpoint/x'
    expect(detectStop('facebook', page(fixture('social/fb-login.html'), url))).toBe('checkpoint')
    expect(detectStop('facebook', page('<div class="g-recaptcha"></div><input name="pass">'))).toBe(
      'captcha',
    )
  })

  test('a phrase inside another word is not a match', () => {
    expect(detectStop('facebook', page('<p>yourtemporarily blockedness</p>'))).toBeNull()
  })

  test('an unparseable URL is read as text', () => {
    expect(detectStop('facebook', page(ordinary, 'not a url /checkpoint'))).toBe('checkpoint')
    expect(detectStop('facebook', page(ordinary, 'not a url', null))).toBeNull()
  })
})

describe('tiktok stop pages', () => {
  test('profiles and searches are not stops', () => {
    for (const f of ['tiktok-profile.html', 'tiktok-search.html']) {
      expect(
        detectStop('tiktok', page(fixture(`social/${f}`), 'https://www.tiktok.com/@x')),
      ).toBeNull()
    }
  })

  test('captcha, login, rate limit', () => {
    const u = 'https://www.tiktok.com/@x'
    expect(detectStop('tiktok', page(fixture('social/tiktok-captcha.html'), u))).toBe('captcha')
    expect(
      detectStop('tiktok', page(ordinary, 'https://www.tiktok.com/login?redirect_url=x')),
    ).toBe('login_wall')
    expect(
      detectStop('tiktok', page('<p>Maximum number of attempts reached. Try again later.</p>', u)),
    ).toBe('rate_limited')
    expect(detectStop('tiktok', page(ordinary, u, 429))).toBe('rate_limited')
    expect(detectStop('tiktok', page('<p>Drag the slider to fit the puzzle</p>', u))).toBe(
      'captcha',
    )
  })

  test('facebook markers do not apply to tiktok', () => {
    expect(
      detectStop('tiktok', page(fixture('social/fb-login.html'), 'https://www.tiktok.com/@x')),
    ).toBeNull()
  })
})

describe('SocialStopError', () => {
  test('a non-retryable crawl error with a code per reason', () => {
    const e = new SocialStopError('captcha')
    expect(e).toMatchObject({ code: 'social_stop_captcha', retryable: false, reason: 'captcha' })
    expect(isSocialStop(e)).toBe(true)
    expect(isSocialStop(new Error('x'))).toBe(false)
  })
})
