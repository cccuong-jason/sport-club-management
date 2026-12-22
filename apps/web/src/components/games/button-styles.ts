import { cn } from '@/lib/utils'

/** Button looks shared by the game pages' client components (tokens only). */
const base =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-4 text-sm font-semibold transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-60'
export const buttonStyles = {
  primary: cn(base, 'bg-action text-action-foreground hover:bg-action/90'),
  // Calm (DESIGN.md 5.1): filled, no outlines.
  secondary: cn(base, 'bg-surface-raised text-foreground hover:bg-muted'),
  // The tint and the icon carry the danger; the words stay in the foreground colour (AA).
  danger: cn(base, 'bg-danger/15 text-foreground hover:bg-danger/25 [&>svg]:text-danger'),
  small: 'min-h-9 px-3',
}
