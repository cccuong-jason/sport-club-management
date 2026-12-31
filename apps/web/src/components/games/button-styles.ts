import { cn } from '@/lib/utils'

/**
 * Button looks for the game pages' client components: the four of `.btn` (styles/match.css).
 */
const base = 'btn disabled:pointer-events-none'
export const buttonStyles = {
  primary: cn(base, 'btn-primary'),
  // Flat (DESIGN.md 5.1): filled, no outlines.
  secondary: cn(base, 'btn-secondary'),
  quiet: cn(base, 'btn-quiet'),
  danger: cn(base, 'btn-danger'),
  small: 'btn-small',
}

/** The join form's id: the position is picked in the line-up's panel, the button is in the dock. */
export const JOIN_FORM = 'join-game'
