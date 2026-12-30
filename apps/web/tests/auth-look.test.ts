import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CLERK_LOOK, SHORT_PHONE } from '@/components/auth/look'

/* On a short phone Clerk's form and the banner above it give up room together, or its button is under the
   screen again (e2e/rally.spec.ts has the sums). */
describe("Clerk's form on a short phone", () => {
  const { card, main, form, formFieldInput, formButtonPrimary, socialButtonsBlockButton } =
    CLERK_LOOK.elements

  it('is tighter on the same screens as the banner is lower', () => {
    const css = readFileSync('src/styles/hero.css', 'utf8')
    const rule = css.slice(css.indexOf(`${SHORT_PHONE} {`))
    expect(css).toContain(`${SHORT_PHONE} {`)
    expect(rule.slice(0, rule.indexOf('}'))).toContain('--least: 9.75rem')
    for (const part of [card, main, form]) expect(part[SHORT_PHONE]).toHaveProperty('gap')
  })

  it('keeps room for the edges and focus rings of its fields, and the size of what is touched', () => {
    expect(card[SHORT_PHONE].padding).toBe('1.75rem 0.25rem')
    for (const touched of [formFieldInput, formButtonPrimary, socialButtonsBlockButton]) {
      expect(touched).not.toHaveProperty([SHORT_PHONE])
      expect(parseFloat(touched.minHeight) * 16).toBeGreaterThanOrEqual(44)
    }
  })
})
