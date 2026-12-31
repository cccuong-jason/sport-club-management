import { FRAME, type Face, type Place, type Size } from '@scm/card'

/*
 * A card picture on the player's own device (ADR 0076). The picture they pick stays in this page:
 * what is sent is the finished crop, drawn anew on a canvas, so it holds pixels and nothing else.
 */

/** The longest side the work is done on: more than the card shows, little enough for a small phone. */
const WORK = 1280
/** The finished crop, three times the card's own units. */
const SCALE = 3
export const OUT = { width: FRAME.width * SCALE, height: FRAME.height * SCALE }
/** Below this the card looks blurred. */
export const SMALL = 600

export type Opened = { canvas: HTMLCanvasElement; small: boolean }

const canvasOf = ({ width, height }: Size) => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width)
  canvas.height = Math.round(height)
  return canvas
}

/** Draws a picture or a video's present image, no larger than needed and the right way up. */
export function openImage(source: CanvasImageSource, size: Size, mirrored = false): Opened {
  const k = Math.min(1, WORK / Math.max(size.width, size.height))
  const canvas = canvasOf({ width: size.width * k, height: size.height * k })
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  if (mirrored) {
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return { canvas, small: Math.min(size.width, size.height) < SMALL }
}

export async function openFile(file: Blob): Promise<Opened> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    return openImage(bitmap, bitmap)
  } finally {
    bitmap.close()
  }
}

/** A detector's box runs from the brows to the chin; a head is taller, and its middle higher. */
export const headOf = (box: {
  originX: number
  originY: number
  width: number
  height: number
}): Face => ({
  x: box.originX + box.width / 2,
  y: box.originY + box.height * 0.42,
  height: box.height * 1.4,
})

/** Soft between "surely not" and "surely", so that hair keeps an edge without a halo. */
export function alphaOf(confidence: number): number {
  const t = Math.min(1, Math.max(0, (confidence - 0.35) / 0.45))
  return Math.round(t * t * (3 - 2 * t) * 255)
}

/** The mask covers the head it was cut around, and neither nothing nor the whole picture. */
export function goodCut(mask: Float32Array, size: Size, face: Face): boolean {
  let sum = 0
  for (let i = 0; i < mask.length; i += 7) sum += mask[i]! > 0.5 ? 1 : 0
  const share = sum / Math.ceil(mask.length / 7)
  if (share < 0.02 || share > 0.94) return false
  let inside = 0
  let count = 0
  const r = face.height * 0.28
  for (let y = Math.max(0, face.y - r); y < Math.min(size.height, face.y + r); y += 3)
    for (let x = Math.max(0, face.x - r); x < Math.min(size.width, face.x + r); x += 3) {
      inside += mask[Math.floor(y) * size.width + Math.floor(x)]! > 0.6 ? 1 : 0
      count++
    }
  return count > 0 && inside / count > 0.9
}

/** The same picture without its background. */
export function cutOut(source: HTMLCanvasElement, mask: Float32Array): HTMLCanvasElement {
  const canvas = canvasOf(source)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(source, 0, 0)
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < mask.length; i++) image.data[i * 4 + 3] = alphaOf(mask[i]!)
  ctx.putImageData(image, 0, 0)
  return canvas
}

const blobOf = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob>((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error('No picture'))), type, quality),
  )

/** What is seen in the card's frame, as a file. A browser that cannot write WebP writes PNG or JPEG. */
export async function finish(
  source: HTMLCanvasElement,
  at: Place,
  cutout: boolean,
): Promise<{ blob: Blob; data: string }> {
  const canvas = canvasOf(OUT)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    source,
    (at.x - FRAME.x) * SCALE,
    (at.y - FRAME.y) * SCALE,
    source.width * at.scale * SCALE,
    source.height * at.scale * SCALE,
  )
  let blob = await blobOf(canvas, 'image/webp', 0.9)
  if (blob.type !== 'image/webp' && !cutout) blob = await blobOf(canvas, 'image/jpeg', 0.9)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { blob, data: btoa(text) }
}
