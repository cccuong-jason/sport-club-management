import { cn } from '@/lib/utils'
import { LOGO_HEIGHT, LOGO_MARKUP, LOGO_VIEW, LOGO_WIDTH } from './logo-markup'

/** The jersey and the name. `name` is the brand's name in words, for everyone who cannot see it. */
export function Logo({ name, className }: { name: string; className?: string }) {
  return (
    <svg
      role="img"
      aria-label={name}
      viewBox={LOGO_VIEW}
      width={LOGO_WIDTH}
      height={LOGO_HEIGHT}
      className={cn('logo', className)}
      dangerouslySetInnerHTML={{ __html: LOGO_MARKUP }}
    />
  )
}
