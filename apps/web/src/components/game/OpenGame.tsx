import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import { cn } from '@/lib/utils'
import { PhotoHead } from './PhotoHead'
import { wholeName } from '@/lib/venue-name'

/**
 * One game opened in place (the chosen day of My schedule, the open game of Find a game): the photo with hour
 * and date, the title, the pitch with the distance, the shirts, and its buttons (the first is the main one).
 */
export function OpenGame({
  title,
  place,
  distance,
  shirts,
  count,
  note,
  heading: Heading = 'h3',
  className,
  children,
  ...head
}: Parameters<typeof PhotoHead>[0] & {
  title: ReactNode
  place: ReactNode
  /** `<Distance separator=", " />`. */
  distance?: ReactNode
  /** `<PlayerShirts>`. */
  shirts?: ReactNode
  /** One of "7 places left" and "3/5". */
  count?: ReactNode
  /** One short line: the levels, or how the game stands. */
  note?: ReactNode
  heading?: 'h2' | 'h3'
  /** `panel`: a white panel of its own. */
  className?: string
  /** One or two buttons. */
  children?: ReactNode
}) {
  return (
    <article className={cn('open-game', className)}>
      <PhotoHead {...head} />
      <div className="open-game-in">
        <Heading>{title}</Heading>
        <p className="game-place">
          <Icon name="place" upright />
          <span>
            {typeof place === 'string' ? wholeName(place) : place}
            {distance}
          </span>
        </p>
        {(shirts || count) && (
          <p className="game-shirts-line">
            {shirts}
            {count && <b>{count}</b>}
          </p>
        )}
        {note && <p className="open-game-note">{note}</p>}
        {children && <div className="open-game-actions">{children}</div>}
      </div>
    </article>
  )
}
