import type { FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision'
import type { Face } from '@scm/card'
import { headOf } from './prepare'

/*
 * Where a face is and what is the background, worked out on the device (ADR 0076). It finds a face;
 * it does not know whose, and nothing about it is kept. The library and its two models are our own
 * files (public/vision), asked for only when somebody starts a picture. Its version is fixed on
 * purpose: from 1.0 it reports its use to Google.
 */

const LIBRARY = '/vision/tasks.js'
const FILES = { wasmLoaderPath: '/vision/vision.js', wasmBinaryPath: '/vision/vision.wasm' }

type Tools = { faces: FaceDetector; people: ImageSegmenter }
let tools: Promise<Tools> | undefined

async function load(): Promise<Tools> {
  // As the package ships it, not through the bundler: no page's code knows of it.
  const vision = (await import(
    /* webpackIgnore: true */ LIBRARY
  )) as typeof import('@mediapipe/tasks-vision')
  const model = (file: string) => ({
    baseOptions: { modelAssetPath: `/vision/${file}.tflite`, delegate: 'CPU' as const },
    runningMode: 'IMAGE' as const,
  })
  // One after the other: both load the same library.
  const faces = await vision.FaceDetector.createFromOptions(FILES, model('face'))
  const people = await vision.ImageSegmenter.createFromOptions(FILES, {
    ...model('people'),
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  })
  return { faces, people }
}

/** Throws where the device cannot run it; the next try starts anew. */
export function loadVision(): Promise<Tools> {
  tools ??= load().catch((e: unknown) => {
    tools = undefined
    throw e
  })
  return tools
}

/** The largest face, or null. */
export function findFace({ faces }: Tools, image: HTMLCanvasElement): Face | null {
  const boxes = faces
    .detect(image)
    .detections.flatMap((d) => (d.boundingBox ? [d.boundingBox] : []))
  const largest = boxes.sort((a, b) => b.height - a.height)[0]
  return largest ? headOf(largest) : null
}

/** How surely each pixel belongs to a person; null when it cannot tell. */
export function personMask({ people }: Tools, image: HTMLCanvasElement): Float32Array | null {
  const result = people.segment(image)
  try {
    const mask = result.confidenceMasks?.[0]
    if (!mask || mask.width !== image.width || mask.height !== image.height) return null
    return mask.getAsFloat32Array().slice()
  } finally {
    result.close()
  }
}
