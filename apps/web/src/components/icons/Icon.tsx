import { cn } from '@/lib/utils'
import { MATERIAL_SYMBOLS, type MaterialSymbol } from './material-symbols'

/*
 * The sport and badge icon set (ADR 0051): Material Symbols, rounded, filled, weight 700, plus a
 * few glyphs of our own drawn to the same weight where Material has none (a futsal ball, a
 * table-tennis paddle). Lucide stays for generic UI chrome (menus,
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

type Glyph = keyof typeof GLYPHS

function GlyphIcon({ name, className }: IconProps & { name: Glyph }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      className={cn('size-4 shrink-0 fill-current', className)}
    >
      {GLYPHS[name]}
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
