#!/usr/bin/env node
/*
 * Cuts the strips of the section "handoff" (ADR 0084) for the web. Nothing in the app's build runs it.
 *
 *   node design/landing/build_handoff.mjs <folder of the strips> apps/web/public/landing
 *
 * A strip is one pose beside the next, all in one box. AVIF, and a soft
 * resize: together a third of the WebP strips' size.
 * It prints what components/landing/effects/handoff-art.ts has to say. A new render gets a new VERSION here and there.
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Next brings sharp along; the app itself does not depend on it.
const sharp = createRequire(
  createRequire(join(process.cwd(), 'apps/web/package.json')).resolve('next'),
)('sharp')

const VERSION = 'v1'
const [from, to] = process.argv.slice(2)
/** Pixels of one metre in the file: about 1.15 times the drawn size on a wide screen, 2 on a phone. */
const METRE = { hug: 312, free: 312 }
const SPORT = 290
const QUALITY = 40
/** Poses, the size of one, where the ground under the person is in it, and its pixels of a metre. */
const STRIPS = {
  hug: [6, 290, 690, 146, 688.5, 416.667],
  free: [6, 395, 794, 230, 794.5, 416.667],
  football: [7, 390, 631, 150, 629.76, 352.941],
  badminton: [7, 605, 870, 274, 913.76, 352.941],
  basketball: [7, 470, 775, 202, 802.76, 352.941],
  pickleball: [7, 400, 619, 96, 617.76, 352.941],
  volleyball: [7, 518, 710, 246, 780.76, 352.941],
  tennis: [7, 564, 772, 279, 764.76, 352.941],
  futsal: [7, 373, 603, 105, 601.76, 352.941],
  table_tennis: [7, 430, 627, 130, 625.76, 352.941],
}

let total = 0
for (const [name, [n, w, h, ax, ay, m]] of Object.entries(STRIPS)) {
  const k = (METRE[name] ?? SPORT) / m
  const [W, H] = [Math.round(w * k), Math.round(h * k)]
  const file = join(from, `${name in METRE ? '' : 's_'}${name}.webp`)
  const poses = await Promise.all(
    Array.from({ length: n }, async (_, i) => ({
      input: await sharp(file)
        .extract({ left: i * w, top: 0, width: w, height: h })
        .resize(W, H, { fit: 'fill', kernel: 'mitchell' })
        .png()
        .toBuffer(),
      left: i * W,
      top: 0,
    })),
  )
  const { size } = await sharp({
    create: { width: n * W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(poses)
    .avif({ quality: QUALITY, effort: 5, chromaSubsampling: '4:2:0' })
    .toFile(join(to, `play-${name.replace('_', '-')}.${VERSION}.avif`))
  total += size
  const r = (v) => Math.round(v * 10) / 10
  console.log(
    `  ${name}: [${n}, ${W}, ${H}, ${r(ax * k)}, ${r(ay * k)}, ${r(m * k)}], // ${Math.round(size / 1024)} KB`,
  )
}
console.log(Math.round(total / 1024), 'KB')
