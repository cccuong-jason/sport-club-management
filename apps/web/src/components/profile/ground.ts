import type { CSSProperties } from 'react'

/** The sports with a ground of their own (styles/tokens.css); this small so that a client may ask. */
const GROUNDS = [
  'football',
  'futsal',
  'basketball',
  'volleyball',
  'badminton',
  'tennis',
  'pickleball',
  'table-tennis',
]

/** A sport's name in the styles; one without a ground has football's. */
export function groundOf(sport: string): string {
  const key = sport.replace('_', '-')
  return GROUNDS.includes(key) ? key : 'football'
}

/**
 * The colours of a profile page (ADR 0070): `--g` the ground, `--f` the floor, `--n` that colour as
 * a number on the page. Futsal's ground is light, so its words and marks are dark.
 */
export function groundStyle(sport: string): CSSProperties {
  const id = groundOf(sport)
  const light = id === 'futsal'
  return {
    '--g': `hsl(var(--ground-${id}))`,
    '--f': `hsl(var(--floor-${id}))`,
    '--n': `hsl(var(--number-${id}))`,
    '--on-ground': `var(--brand-${light ? 'ink' : 'cream'})`,
    '--mark': `var(--brand-${light ? 'ink' : 'sun'})`,
    ...(light && { '--best': 'var(--brand-tomato)' }),
    ...(id === 'football' && { '--field': 'hsl(var(--field-football))' }),
  } as CSSProperties
}
