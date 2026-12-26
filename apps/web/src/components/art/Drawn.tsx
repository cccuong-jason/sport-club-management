import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { markup, type Picture } from './draw'

/** The room of the drawn kit (brand/Player), so a person can stand wherever it stood. */
export const PERSON_VIEW = [-95, -232, 190, 240] as const

/** The markup around any picture. */
export function Drawn({
  pic,
  one,
  sport,
  className,
  children,
}: {
  pic: Picture
  /** One person, in the box of a `player`. */
  one?: boolean
  sport?: string
  className?: string
  children?: ReactNode
}) {
  const view = one ? PERSON_VIEW : pic.view
  return (
    <span aria-hidden className={cn(one ? 'player' : 'scene', className)}>
      <svg
        className="art"
        viewBox={view.join(' ')}
        width={view[2]}
        height={view[3]}
        data-art={one ? 'one' : 'scene'}
        data-sport={sport}
        dangerouslySetInnerHTML={{ __html: markup(pic) }}
      />
      {children}
    </span>
  )
}
