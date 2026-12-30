import { randomUUID } from 'node:crypto'
import { DomainError } from '../domain/context'
import { MAX_IMAGE_BYTES, sniffImageType } from '../storage'

/*
 * The picture of a player card (ADR 0074). Whatever a client sends is decoded to pixels and written
 * as a new WebP file, so no EXIF, place or time of the original can survive, and nothing that only
 * pretends to be a picture is ever stored.
 */

export type CardPhotoFile = { key: string; bytes: Uint8Array; width: number; height: number }

/** Big enough for a card on a dense phone screen and in a shared picture. */
const MAX = { width: 1000, height: 1400 }
const MIN_SIDE = 200
/** A small file can unpack into a huge picture. */
const MAX_PIXELS = 24_000_000

const refuse = (why: string) => new DomainError('validation_failed', why)

export async function prepareCardPhoto(input: Uint8Array): Promise<CardPhotoFile> {
  if (input.length === 0) throw refuse('Empty file')
  if (input.length > MAX_IMAGE_BYTES) throw refuse('Image is larger than 2 MB')
  if (!sniffImageType(input)) throw refuse('Only JPEG, PNG or WebP images')
  // Loaded only when somebody sends a picture: it brings a native library.
  const { default: sharp } = await import('sharp')
  try {
    const { data, info } = await sharp(input, {
      limitInputPixels: MAX_PIXELS,
      failOn: 'error',
      pages: 1,
    })
      // Turns the pixels the way the EXIF says, then the EXIF goes: only pixels are written.
      .rotate()
      .resize({ ...MAX, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84, alphaQuality: 90, effort: 4 })
      .toBuffer({ resolveWithObject: true })
    if (Math.min(info.width, info.height) < MIN_SIDE) throw refuse('Image is too small')
    return {
      key: `card-photos/${randomUUID()}.webp`,
      bytes: new Uint8Array(data),
      width: info.width,
      height: info.height,
    }
  } catch (e) {
    if (e instanceof DomainError) throw e
    throw refuse('This picture cannot be read')
  }
}
