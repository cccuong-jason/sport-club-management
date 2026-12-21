import { cn } from '@/lib/utils'
import { MATERIAL_SYMBOLS, type MaterialSymbol } from './material-symbols'

/*
 * The sport and badge icon set (ADR 0051): Material Symbols, rounded, filled, weight 700, plus a
 * few glyphs of our own drawn to the same weight where Material has none (a filled person in
 * three poses, a futsal ball, a table-tennis paddle). Lucide stays for generic UI chrome (menus,
 * navigation, forms), where its outline style already sits; inside match cards and badges only
 * this set is used, so one card never mixes outline and filled icons.
 *
 * Icons are decorative (aria-hidden): every badge and chip carries its meaning in text.
 */

type IconProps = { className?: string }

/** A Material Symbol, filled, in the current text colour. */
export function Icon({ name, className }: IconProps & { name: MaterialSymbol }) {
  return (
    <svg
      viewBox="0 -960 960 960"
      aria-hidden
      focusable="false"
      className={cn('size-4 shrink-0 fill-current', className)}
    >
      <path d={MATERIAL_SYMBOLS[name]} />
    </svg>
  )
}

/** Our own glyphs, drawn on a 24 grid with Material's filled 700 weight and rounded joins. */
const GLYPHS = {
  /** A player standing. */
  personStanding: (
    <>
      <circle cx="12" cy="4.6" r="3.1" />
      <path d="M8.3 9.1h7.4a2.6 2.6 0 0 1 2.6 2.6v4.4a1.1 1.1 0 0 1-1.1 1.1h-1.4v4.3a1.5 1.5 0 0 1-1.5 1.5h-4.6a1.5 1.5 0 0 1-1.5-1.5v-4.3H6.8a1.1 1.1 0 0 1-1.1-1.1v-4.4a2.6 2.6 0 0 1 2.6-2.6Z" />
    </>
  ),
  /** A player with a racket raised. */
  personRacket: (
    <>
      <circle cx="9.6" cy="4.8" r="3.1" />
      <path d="M6 9.3h6.6a2.6 2.6 0 0 1 2.6 2.6v4.2a1.1 1.1 0 0 1-1.1 1.1h-1.3v4.3a1.5 1.5 0 0 1-1.5 1.5H7.2a1.5 1.5 0 0 1-1.5-1.5v-4.3H4.5a1.1 1.1 0 0 1-1.1-1.1v-4.2A2.6 2.6 0 0 1 6 9.3Z" />
      <path d="m14 10.6 2.9-3.9a1 1 0 0 1 1.6 1.2l-2.9 3.9a1 1 0 0 1-1.6-1.2Z" />
      <path
        fillRule="evenodd"
        d="M19.6.9c1.9.6 2.8 2.7 2 4.6-.8 1.9-2.9 2.9-4.7 2.3-1.9-.6-2.8-2.7-2-4.6.8-1.9 2.9-2.9 4.7-2.3Zm-.5 1.5c-1-.3-2.3.3-2.8 1.4-.5 1.1 0 2.3 1 2.6 1 .3 2.3-.3 2.8-1.4.5-1.1 0-2.3-1-2.6Z"
      />
    </>
  ),
  /** A player kicking, ball at the foot. */
  personKicking: (
    <>
      <circle cx="8.6" cy="4.6" r="3.1" />
      <path d="M5.3 9.1h5.9a2.4 2.4 0 0 1 2.4 2.4v2.4l3.7 1.8a1.3 1.3 0 0 1-1.1 2.3l-2.6-1.2v4.7a1.5 1.5 0 0 1-3 0v-4.2h-.9v4.2a1.5 1.5 0 0 1-3 0v-4.6H5.6a1.1 1.1 0 0 1-1.1-1.1v-3.8a2.4 2.4 0 0 1 .8-2.1Z" />
      <circle cx="20" cy="19.6" r="2.4" />
    </>
  ),
  /** A futsal ball: a smaller, low-bounce ball with a central panel. */
  futsalBall: (
    <path
      fillRule="evenodd"
      d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm0 5.2-3.3 2.4 1.3 3.9h4l1.3-3.9L12 7.2Zm-6.9 3.9a7.4 7.4 0 0 0 1 4.4l1.6-.2.8-2.5-2.1-1.6-1.3-.1Zm13.8 0-1.3.1-2.1 1.6.8 2.5 1.6.2a7.4 7.4 0 0 0 1-4.4ZM12 4.6a7.4 7.4 0 0 0-3.9 1.1l.4 1.6 2.5 1.6h2l2.5-1.6.4-1.6A7.4 7.4 0 0 0 12 4.6Zm-2 11.1-1.4 1.1.7 1.9a7.4 7.4 0 0 0 5.4 0l.7-1.9-1.4-1.1h-4Z"
    />
  ),
  /** A table-tennis paddle and ball. */
  paddle: (
    <>
      <path d="M10.6 2.6a7.2 7.2 0 0 1 5.3 12.2l-1.1 1.1 4.7 4.7a1.4 1.4 0 0 1-2 2l-4.7-4.7-1.1 1.1A7.2 7.2 0 1 1 10.6 2.6Z" />
      <circle cx="20" cy="5" r="2.3" />
    </>
  ),
} as const

export type Glyph = keyof typeof GLYPHS

/** Dashed outline of a glyph: an empty place for that player. */
const OUTLINE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeDasharray: '2.2 1.8',
}

export function GlyphIcon({
  name,
  outline = false,
  className,
}: IconProps & { name: Glyph; outline?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      className={cn('size-4 shrink-0 fill-current', className)}
    >
      {outline ? <g {...OUTLINE}>{GLYPHS[name]}</g> : GLYPHS[name]}
    </svg>
  )
}

/** A glyph placed inside another SVG (a court), in that SVG's units. */
export function GlyphShape({
  name,
  x,
  y,
  size,
  outline = false,
  className,
}: {
  name: Glyph
  x: number
  y: number
  size: number
  outline?: boolean
  className?: string
}) {
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 24 24" className={className}>
      {outline ? <g {...OUTLINE}>{GLYPHS[name]}</g> : GLYPHS[name]}
    </svg>
  )
}

const SPORT_ICON: Record<string, MaterialSymbol | Glyph> = {
  football: 'sports_soccer',
  futsal: 'futsalBall',
  volleyball: 'sports_volleyball',
  basketball: 'sports_basketball',
  badminton: 'badminton',
  pickleball: 'pickleball',
  tennis: 'sports_tennis',
  table_tennis: 'paddle',
}

const isGlyph = (n: string): n is Glyph => n in GLYPHS

/** The sport's icon; an unknown sport gets Material's generic one. */
export function SportIcon({ sport, className }: IconProps & { sport: string }) {
  const name = SPORT_ICON[sport] ?? 'sports'
  return isGlyph(name) ? (
    <GlyphIcon name={name} className={className} />
  ) : (
    <Icon name={name} className={className} />
  )
}
