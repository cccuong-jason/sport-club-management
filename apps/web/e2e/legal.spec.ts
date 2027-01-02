import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { msg } from './messages'

/*
 * The privacy page and the terms (ADR 0096). The e2e server shows them as a draft while the owner's
 * values are open (COMPONENT_GALLERY); tests/legal.test.tsx proves they are closed elsewhere.
 */

const PAGES = ['privacy', 'terms'] as const
const LOCALES = ['vi', 'en'] as const

for (const locale of LOCALES)
  for (const page of PAGES)
    test(`${page}, ${locale}: readable in both themes, and the contents lead to each part`, async ({
      page: tab,
    }) => {
      test.slow()
      // A jump, not a scroll of a second that the next press would cut short.
      await tab.emulateMedia({ reducedMotion: 'reduce' })
      await tab.goto(`/${locale}/${page}`)
      await expect(tab.locator('html')).toHaveAttribute('lang', locale)
      await expect(
        tab.getByRole('heading', { level: 1, name: msg(locale, `Legal.${page}.title`) }),
      ).toBeVisible()
      // No key or tag is left in the words.
      const words = await tab.locator('main').innerText()
      expect(words).not.toMatch(/Legal\.|<\/?[a-z]+>|\{[a-z]+\}/)
      for (const theme of ['light', 'dark']) {
        await tab.evaluate(
          (dark) => document.documentElement.classList.toggle('dark', dark),
          theme === 'dark',
        )
        await expectNoSeriousA11yViolations(tab)
      }
      const contents = tab.getByRole('navigation', { name: msg(locale, 'Legal.toc') })
      for (const link of await contents.getByRole('link').all()) {
        const target = (await link.getAttribute('href'))!
        await link.click()
        await expect(tab.locator(target).getByRole('heading').first()).toBeInViewport()
      }
    })

test('the start page, the new account and the account page lead there', async ({ page }) => {
  await page.goto('/vi')
  const foot = page.getByRole('contentinfo')
  for (const p of PAGES)
    await expect(foot.getByRole('link', { name: msg('vi', `Legal.${p}.title`) })).toHaveAttribute(
      'href',
      `/vi/${p}`,
    )
  await page.goto('/vi/sign-up')
  for (const p of PAGES) await expect(page.locator(`.legal-note a[href="/vi/${p}"]`)).toBeVisible()
  await page.request.get('/api/test-auth?as=e2e_member', { maxRedirects: 0 })
  await page.goto('/vi/profile/account')
  const line = page.getByRole('navigation', { name: msg('vi', 'Legal.links') })
  await line.getByRole('link', { name: msg('vi', 'Legal.privacy.title') }).click()
  await expect(page).toHaveURL('/vi/privacy')
  await page.getByRole('link', { name: msg('vi', 'Shell.language.en') }).click()
  await expect(page).toHaveURL('/en/privacy')
})
