#!/usr/bin/env node
/* global document, window, scrollTo, scrollY, innerHeight, requestAnimationFrame -- some functions run in the page */
/*
 * How smoothly the landing scrolls (ADR 0097). Measures a running production build; nothing in the build or in CI runs it:
 * times depend on the machine. What CI holds on to is counted in e2e/landing-light.spec.ts.
 *
 *   node scripts/landing-perf.mjs <url> [--phone] [--gpu=<angle backend>] [--dpr=1] [--cpu=1] [--runs=3] [--seconds=11]
 *                                 [--css='<rules>'] [--json]
 *
 * --gpu      with a graphics card: `metal` on a Mac, `vulkan` or `gl` elsewhere. Without it nothing uses one, which
 *            stands for a weak machine. The line "renderer" says what the browser really got.
 * --cpu      how many times slower the processor is made.
 * --css      rules that are added to the page, to see what one thing costs.
 *
 * Every run is a new browser: the first scroll after a fresh load is the one that counts.
 */
import { chromium } from '@playwright/test'

const url = process.argv[2]
if (!url || url.startsWith('--')) {
  console.error('usage: node scripts/landing-perf.mjs <url> [--phone] [--gpu=metal] [--cpu=4] ...')
  process.exit(2)
}
const given = Object.fromEntries(
  process.argv.slice(3).map((a) => {
    const [name, ...value] = a.replace(/^--/, '').split('=')
    return [name, value.join('=') || true]
  }),
)
const phone = Boolean(given.phone)
const cpu = Number(given.cpu ?? 1)
const runs = Number(given.runs ?? 3)
const seconds = Number(given.seconds ?? 11)
const args = given.gpu
  ? [
      '--enable-gpu',
      `--use-angle=${given.gpu}`,
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      ...(given.gpu === 'vulkan' ? ['--enable-features=Vulkan'] : []),
    ]
  : ['--disable-gpu']

const launch = () =>
  chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }))

/** Scrolls from the top to the end in the page and returns every frame's length by section. */
function scrollBy(duration) {
  const sections = [...document.querySelectorAll('main .lp-section, main .lp-sports, footer')].map(
    (el) => [el.id || el.className.split(' ').pop(), el.getBoundingClientRect().top + scrollY],
  )
  const end = document.documentElement.scrollHeight - innerHeight
  const out = {}
  return new Promise((done) => {
    let last = performance.now()
    const start = last
    let y = 0
    const frame = (t) => {
      const at = sections.filter(([, top]) => top <= y + innerHeight / 2).pop()
      ;(out[at ? at[0] : 'top'] ??= []).push(t - last)
      last = t
      y = Math.min(end, ((t - start) / duration) * end)
      scrollTo({ top: y, behavior: 'instant' })
      if (t - start < duration) requestAnimationFrame(frame)
      else done(out)
    }
    requestAnimationFrame(frame)
  })
}

async function once() {
  const browser = await launch()
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: Number(given.dpr ?? 1),
    hasTouch: phone,
    isMobile: phone,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(url).origin,
          localStorage: [{ name: 'scm-location-asked', value: '1' }],
        },
      ],
    },
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  let bytes = 0
  await cdp.send('Network.enable')
  cdp.on('Network.loadingFinished', (e) => void (bytes += e.encodedDataLength))
  await page.addInitScript(() => {
    window.__shift = 0
    window.__paint = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value
    }).observe({ type: 'layout-shift', buffered: true })
    new PerformanceObserver((list) => {
      window.__paint = list.getEntries().at(-1).startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
  })
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
  await page.goto(url, { waitUntil: 'load' })
  if (given.css) await page.addStyleTag({ content: given.css })
  await page.waitForTimeout(2000)
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'none'
  })

  // Before the scroll: what it brings into view would count as a later largest paint.
  const paint = await page.evaluate(() => window.__paint)
  const work = {}
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value)
      if (e.ph === 'X' && e.dur) {
        const sum = (work[e.name] ??= { ms: 0, max: 0 })
        sum.ms += e.dur / 1000
        sum.max = Math.max(sum.max, e.dur / 1000)
      }
  })
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: { includedCategories: ['devtools.timeline', 'toplevel', 'cc', 'gpu', 'viz'] },
  })
  const frames = await page.evaluate(scrollBy, seconds * 1000)
  const finished = new Promise((done) => cdp.once('Tracing.tracingComplete', done))
  await cdp.send('Tracing.end')
  await finished
  const shift = await page.evaluate(() => window.__shift)
  await browser.close()
  if (given.tasks)
    console.log(
      Object.entries(work)
        .sort(([, a], [, b]) => b.ms - a.ms)
        .slice(0, 40)
        .map(([name, { ms, max }]) => `${name}: ${ms.toFixed(0)} ms, longest ${max.toFixed(1)}`)
        .join('\n'),
    )

  const sections = Object.entries(frames).map(([name, all]) => {
    const sorted = [...all].sort((a, b) => a - b)
    return {
      name,
      p50: sorted[sorted.length >> 1],
      p95: sorted[Math.floor(sorted.length * 0.95)],
      max: sorted.at(-1),
    }
  })
  return {
    renderer,
    sections,
    gpu: work.GPUTask ?? { ms: 0, max: 0 },
    raster: work.RasterTask ?? { ms: 0, max: 0 },
    // Putting a frame together: what a weak machine has no time for.
    draw: work['Display::DrawAndSwap'] ?? { ms: 0, max: 0 },
    megabytes: bytes / 1e6,
    paint,
    shift,
  }
}

const all = []
for (let i = 0; i < runs; i++) all.push(await once())

if (given.json) console.log(JSON.stringify(all))
else {
  const list = (pick, digits = 0) => all.map((r) => pick(r).toFixed(digits)).join(' / ')
  console.log(
    `${url} ${phone ? 'phone' : 'desktop'} cpu/${cpu} ${given.gpu ? 'gpu' : 'no gpu'}, ${runs} runs`,
  )
  console.log(`renderer: ${all[0].renderer}`)
  console.log('section        p50 ms             p95 ms             longest ms')
  for (const { name } of all[0].sections) {
    const of = (key) => list((r) => r.sections.find((s) => s.name === name)?.[key] ?? 0, 1)
    console.log(
      `${name.slice(0, 13).padEnd(14)} ${of('p50').padEnd(18)} ${of('p95').padEnd(18)} ${of('max')}`,
    )
  }
  console.log(`gpu tasks:      ${list((r) => r.gpu.ms)} ms, longest ${list((r) => r.gpu.max)} ms`)
  console.log(
    `raster tasks:   ${list((r) => r.raster.ms)} ms, longest ${list((r) => r.raster.max)} ms`,
  )
  console.log(`drawing:        ${list((r) => r.draw.ms)} ms, longest ${list((r) => r.draw.max)} ms`)
  console.log(`loaded:         ${list((r) => r.megabytes, 2)} MB`)
  console.log(`largest paint:  ${list((r) => r.paint)} ms`)
  console.log(`layout shift:   ${list((r) => r.shift, 4)}`)
}
