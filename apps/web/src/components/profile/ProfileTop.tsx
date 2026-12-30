import type { CSSProperties, ReactNode, Ref } from 'react'
import { groundOf, groundStyle } from './ground'

/** Letters of the longest line: its longest word, or a third of a name of many words. A hyphen ends a line too. */
function longest(title: string) {
  const letters = (w: string) => [...w.normalize('NFC')].length
  return Math.max(4, ...title.split(/\s+|(?<=-)/).map(letters), letters(title) / 2.6)
}

/**
 * The one large colour area of a profile page (ADR 0070), in the colour of the sport; the top bar
 * lies on it (styles/hero.css). `figure` is somebody at play on its floor, `portrait` a tile.
 */
export function ProfileTop({
  sport,
  title,
  titleRef,
  tabs = true,
  short = false,
  figure,
  portrait,
  children,
}: {
  sport: string
  title: string
  /** For a step that puts the focus on its title. */
  titleRef?: Ref<HTMLHeadingElement>
  /** The section's row of pages lies on it too. */
  tabs?: boolean
  /** One line of title: what follows is the thing to look at. */
  short?: boolean
  figure?: ReactNode
  portrait?: ReactNode
  /** Under the title. */
  children?: ReactNode
}) {
  return (
    <section
      data-hero={groundOf(sport)}
      data-profile={tabs ? 'tabs' : 'bar'}
      data-figure={figure ? '' : undefined}
      data-short={short || undefined}
      data-stage
      style={groundStyle(sport)}
      className="profile-top bleed"
    >
      <div className="profile-top-in">
        <div className="profile-top-words">
          <h1
            ref={titleRef}
            tabIndex={titleRef ? -1 : undefined}
            className="profile-name"
            style={{ '--long': longest(title) } as CSSProperties}
          >
            {title}
          </h1>
          {children}
        </div>
        {portrait}
        {figure && <div className="profile-figure">{figure}</div>}
      </div>
    </section>
  )
}
