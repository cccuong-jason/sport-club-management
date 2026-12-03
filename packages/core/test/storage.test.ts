import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { localStorage, prepareImageUpload, sniffImageType } from '../src/storage'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])
const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')
const html = new TextEncoder().encode('<svg onload=alert(1)>')
const dirs: string[] = []

afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

test('sniffs images by content, not by name', () => {
  expect(sniffImageType(png)).toBe('image/png')
  expect(sniffImageType(jpg)).toBe('image/jpeg')
  expect(sniffImageType(webp)).toBe('image/webp')
  expect(sniffImageType(html)).toBeNull()
})

test('prepareImageUpload rejects non-images, empty and oversized files', () => {
  expect(() => prepareImageUpload('avatars/u1', html)).toThrow('Only JPEG, PNG or WebP')
  expect(() => prepareImageUpload('avatars/u1', new Uint8Array())).toThrow('Empty')
  expect(() =>
    prepareImageUpload('avatars/u1', new Uint8Array(3 * 1024 * 1024).fill(0xff)),
  ).toThrow('2 MB')
  const { key, contentType } = prepareImageUpload('avatars/u1', png)
  expect(key).toMatch(/^avatars\/u1\/[0-9a-f-]+\.png$/)
  expect(contentType).toBe('image/png')
})

test('local storage round-trips and refuses path traversal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scm-storage-'))
  dirs.push(root)
  const s = localStorage(root)
  const { key, contentType } = prepareImageUpload('avatars/u1', jpg)
  await s.put(key, jpg, contentType)
  expect((await s.get(key))?.contentType).toBe('image/jpeg')
  expect(s.url(key)).toBe(`/files/${key}`)
  await expect(s.get('../../etc/passwd')).rejects.toMatchObject({ code: 'not_found' })
  await s.delete(key)
  expect(await s.get(key)).toBeNull()
})

test('local storage keeps crawler documents with their content type', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scm-docs-'))
  const s = localStorage(root)
  await s.put('crawl/osm/abc123.json', new TextEncoder().encode('{}'), 'application/json')
  expect((await s.get('crawl/osm/abc123.json'))?.contentType).toBe('application/json')
  await expect(s.put('crawl/osm/abc.exe', new Uint8Array([1]), 'x')).rejects.toThrow()
})
