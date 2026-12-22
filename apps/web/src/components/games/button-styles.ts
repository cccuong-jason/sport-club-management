import { cn } from '@/lib/utils'

/**
 * Button looks for the game pages' client components: the v5 buttons (`.btn`, styles/match.css),
 * so a game page's buttons read like the card's. Tokens only.
 */
const base = 'btn disabled:pointer-events-none'
export const buttonStyles = {
  primary: cn(base, 'btn-primary'),
  // Flat (DESIGN.md 5.1): filled, no outlines.
  secondary: cn(base, 'btn-secondary'),
  // The tint and the icon carry the danger; the words stay in the foreground colour (AA).
  danger: cn(base, 'bg-danger/15 text-foreground hover:bg-danger/25 [&>svg]:text-danger'),
  small: 'min-h-9 px-3 text-sm',
}
