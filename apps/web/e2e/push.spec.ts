import { createECDH, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yViolations } from './a11y'
import { expectNoLines, expectSoft, expectTouchTargets } from './calm'
import { msg } from './messages'

/*
 * The bell for everybody (ADR 0086) and push to this browser (ADR 0088). Chromium without Google's services has no
 * push service, so the browser's own part (the permission and the subscription) is a stand-in; the service worker,
 * the server and the database are real.
 */

const vi = (key: string, values?: Record<string, string | number>) => msg('vi', key, values)
const P = (key: string) => vi(`Notifications.push.${key}`)

/** `isNew`: somebody who was never here, so the identity provider's stand-in needs an address for them. */
async function signIn(page: Page, as: string, path: string, isNew = false) {
  if (isNew) {
    await page.request.get(`/api/test-auth?as=${as}`, { maxRedirects: 0 })
    await page.request.post(`/api/test-auth/account?email=${as}@example.com`)
  }
  await page.goto(`/api/test-auth?as=${as}&next=${encodeURIComponent(`/vi${path}`)}`)
}
let count = 0
const someone = () => `push_${test.info().project.name}_${++count}`.toLowerCase()

type Fake = { permission: NotificationPermission; answer: NotificationPermission }
type FakeWindow = Window & { asked: number }

/** A browser that answers the question for the permission with `answer`, and then can subscribe. */
async function fakeBrowser(page: Page, fake: Fake) {
  const keys = createECDH('prime256v1')
  const made = {
    endpoint: `https://push.invalid/${randomBytes(12).toString('hex')}`,
    keys: {
      p256dh: keys.generateKeys('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  }
  await page.addInitScript(
    ([{ permission, answer }, made]) => {
      const w = window as unknown as FakeWindow
      const store = window.sessionStorage
      w.asked = 0
      const now = () => store.getItem('permission') ?? permission
      Object.defineProperty(Notification, 'permission', { get: now })
      Notification.requestPermission = async () => {
        w.asked++
        store.setItem('permission', answer)
        return answer
      }
      const subscription = () =>
        store.getItem('push') && {
          endpoint: made.endpoint,
          options: {},
          toJSON: () => made,
          unsubscribe: async () => {
            store.removeItem('push')
            return true
          },
        }
      Object.assign(PushManager.prototype, {
        getSubscription: async () => subscription() || null,
        subscribe: async () => {
          store.setItem('push', 'yes')
          return subscription()
        },
      })
    },
    [fake, made] as const,
  )
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as FakeWindow).asked)
const openBell = (page: Page) =>
  page.getByRole('button', { name: vi('Notifications.title') }).click()
const bell = (page: Page) => page.getByRole('dialog', { name: vi('Notifications.title') })
const panel = (page: Page) => page.getByRole('region', { name: P('title') })

test('the bell holds games and every club; a tap opens the game or that club', async ({ page }) => {
  const who = `e2e_bell_${test.info().project.name}`
  await signIn(page, who, '/home')
  await openBell(page)
  const rows = bell(page).getByRole('listitem')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(1)).toContainText('Night Owls')
  await expect(rows.filter({ hasText: vi('Notifications.unread') })).toHaveCount(3)
  await expectNoSeriousA11yViolations(page)
  const box = (await bell(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  for (const r of await rows.all())
    expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  await rows.nth(0).getByRole('link').click()
  await expect(page).toHaveURL(/\/vi\/games\/[0-9a-f-]{36}$/)
  await expect(bell(page)).toBeHidden()

  // Not the club that was active.
  await page.goto('/vi/home')
  await openBell(page)
  await expect(rows.filter({ hasText: vi('Notifications.unread') })).toHaveCount(2)
  await rows.nth(1).getByRole('button').click()
  await expect(page).toHaveURL(/\/vi\/team$/)
  await expect(page.locator('main')).toContainText('Night Owls')

  await page.goto('/vi/home')
  await openBell(page)
  await bell(page)
    .getByRole('button', { name: vi('Notifications.markAllRead') })
    .click()
  await expect(rows.filter({ hasText: vi('Notifications.unread') })).toHaveCount(0)
})

test('from the empty bell to on; the settings say the same, send a test and turn it off', async ({
  page,
}) => {
  await fakeBrowser(page, { permission: 'default', answer: 'granted' })
  await signIn(page, someone(), '/home', true)
  await openBell(page)
  const on = bell(page).getByRole('button', { name: P('turnOn') })
  await expect(on).toBeVisible()
  expect(await asked(page)).toBe(0)
  await expectNoSeriousA11yViolations(page)
  await on.click()
  await expect(bell(page)).toContainText(P('on'))
  await expect(on).toHaveCount(0)
  expect(await asked(page)).toBe(1)

  await page.goto('/vi/profile/account')
  const knob = panel(page).getByRole('switch', { name: P('turnOn') })
  await expect(knob).toBeChecked()
  await expectNoLines(page)
  await expectSoft(page)
  await expectTouchTargets(page)
  await expectNoSeriousA11yViolations(page)
  // Nobody answers at the stand-in's address.
  await panel(page)
    .getByRole('button', { name: P('test') })
    .click()
  await expect(panel(page).getByRole('status')).toHaveText(P('tested.failed'))
  await knob.click()
  await expect(knob).not.toBeChecked()
  await page.reload()
  await expect(knob).not.toBeChecked()
  expect(await asked(page)).toBe(0)
})

test('on is this person on this device: somebody else who signs in has it off', async ({
  page,
}) => {
  await fakeBrowser(page, { permission: 'granted', answer: 'granted' })
  await signIn(page, someone(), '/profile/account', true)
  const knob = panel(page).getByRole('switch')
  await knob.click()
  await expect(knob).toBeChecked()
  await signIn(page, someone(), '/profile/account', true)
  await expect(knob).toBeVisible()
  await expect(knob).not.toBeChecked()
})

test('signing out ends it, in the browser and at the server', async ({ page }) => {
  await fakeBrowser(page, { permission: 'granted', answer: 'granted' })
  const who = someone()
  await signIn(page, who, '/profile/account', true)
  const knob = panel(page).getByRole('switch')
  await knob.click()
  await expect(knob).toBeChecked()
  await page.getByRole('button', { name: vi('Account.page.password.change') }).click()
  await page.getByRole('button', { name: vi('Account.page.password.forgot') }).click()
  await expect(page).toHaveURL(/forgot-password/)
  expect(await page.evaluate(() => sessionStorage.getItem('push'))).toBeNull()
  // The browser given its subscription back: the server no longer knows it.
  await page.evaluate(() => sessionStorage.setItem('push', 'yes'))
  await signIn(page, who, '/profile/account')
  await expect(knob).toBeVisible()
  await expect(knob).not.toBeChecked()
})

test('refused: it says where to allow it, and has no switch', async ({ page }) => {
  await fakeBrowser(page, { permission: 'default', answer: 'denied' })
  await signIn(page, someone(), '/profile/account', true)
  await panel(page).getByRole('switch').click()
  // The phone's browser here calls itself an iPhone.
  await expect(panel(page)).toContainText(
    test.info().project.name === 'mobile-390'
      ? vi('Notifications.push.blocked.ios', { brand: vi('Brand.name') })
      : P('blocked.browser'),
  )
  await expect(panel(page).getByRole('switch')).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
})

test('without push in the browser: why, and no button', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'PushManager')
  })
  await signIn(page, someone(), '/home', true)
  await openBell(page)
  const phone = test.info().project.name === 'mobile-390'
  await expect(bell(page)).toContainText(P(phone ? 'homeScreen' : 'unsupported'))
  await expect(bell(page).getByRole('button', { name: P('turnOn') })).toHaveCount(0)
  await expectNoSeriousA11yViolations(page)
})

test('a push that arrives is shown in the reader’s language; its tap leads to the game', async ({
  page,
  context,
}) => {
  const who = `e2e_bell_${test.info().project.name}`
  await signIn(page, who, '/home')
  const cdp = await context.newCDPSession(page)
  const registration = new Promise<string>((done) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      if (registrations[0]) done(registrations[0].registrationId)
    }),
  )
  await cdp.send('ServiceWorker.enable')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  // A headless browser shows no notification, so the worker notes what it would show.
  const worker = context.serviceWorkers()[0]!
  await worker.evaluate(() => {
    const scope = self as unknown as {
      shown: string[][]
      registration: { showNotification: (title: string, o: { body: string }) => Promise<void> }
    }
    scope.shown = []
    scope.registration.showNotification = async (title, { body }) => {
      scope.shown.push([title, body])
    }
  })
  const notificationId = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin,
    registrationId: await registration,
    data: JSON.stringify({
      v: 1,
      notificationId,
      clubId: null,
      category: 'reminders',
      messageKey: 'pushTest',
      params: {},
      link: null,
      tag: notificationId,
      minimal: false,
      receipt: false,
    }),
  })
  const shown = () => worker.evaluate(() => (self as unknown as { shown: string[][] }).shown)
  await expect.poll(shown).toEqual([[vi('Brand.name'), vi('Notifications.messages.pushTest')]])

  // Where a tap leads (public/sw.js opens this address): a test goes home, somebody else's too.
  await page.goto(`/api/notifications/${notificationId}/open`)
  await expect(page).toHaveURL(/\/vi\/home$/)
  await context.clearCookies()
  await page.goto(`/api/notifications/${notificationId}/open`)
  await expect(page).toHaveURL(/\/vi\/sign-in$/)
})
