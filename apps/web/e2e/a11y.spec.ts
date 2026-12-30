import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'

/* The check itself: what fades is judged when it is still, and what is too pale still fails. */

const show = (page: Page, message: string, css = '') =>
  page.setContent(`<!doctype html><html lang="en"><title>Test</title>
    <style>body { background: white; color: black } ${css}</style>
    <main><h1>Page</h1><p id="message" style="${message}">Saved</p></main></html>`)

test('a message that fades is not taken for one with low contrast', async ({ page }) => {
  await show(page, 'transition: opacity 3s')
  await page.evaluate(() => {
    const message = document.getElementById('message')!
    message.addEventListener('transitionend', () => message.remove())
    // Still under way when the page has been scrolled through.
    setTimeout(() => (message.style.opacity = '0'), 300)
  })
  await expectNoSeriousA11yViolations(page)
  await expect(page.locator('#message')).toHaveCount(0)
})

test('nor when it starts to fade while the check reads the page', async ({ page }) => {
  // Half gone at once, so that the first reading meets it.
  await show(page, 'transition: opacity 2s steps(2, jump-start)')
  await page.evaluate(() => {
    const message = document.getElementById('message')!
    message.addEventListener('transitionend', () => message.remove())
    const waiting = setInterval(() => {
      if (!('axe' in window)) return
      clearInterval(waiting)
      message.style.opacity = '0'
    }, 1)
  })
  await expectNoSeriousA11yViolations(page)
  await expect(page.locator('#message')).toHaveCount(0)
})

test('text that is too pale when it is still is reported', async ({ page }) => {
  await show(page, 'color: silver')
  await expect(expectNoSeriousA11yViolations(page)).rejects.toThrow(/color-contrast/)
})

test('text that fades to a pale end is reported, and an endless animation is not waited for', async ({
  page,
}) => {
  await show(
    page,
    'animation: pale 3s forwards',
    '@keyframes pale { to { opacity: 0.4 } } @keyframes blink { to { margin: 0 } } h1 { animation: blink 1s infinite }',
  )
  await expect(expectNoSeriousA11yViolations(page)).rejects.toThrow(/color-contrast/)
})
