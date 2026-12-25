import { statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ART_KEYS, sportArt } from '@/lib/sport-art'

/** The landing's first screen waits for the chosen sport's court (ADR 0066). */
describe('courts of the picker card', () => {
  it.each(ART_KEYS.map((key) => [key]))('%s is a light file', (key) => {
    const { court } = sportArt(key.replace('-', '_'))
    expect(court).not.toBeNull()
    expect(statSync(join(__dirname, '../public', court!.src)).size).toBeLessThan(20_000)
  })
})
