/* eslint-disable @next/next/no-img-element -- the files are already sized and versioned; next/image would add client JS and a resize step for nothing */
import type { ReactNode } from 'react'
import '@/styles/states.css'

/*
 * Nothing to show (ADR 0082): one object on one colour, one short line, one button under it. The colours of each
 * state are in styles/states.css, the files are cut by design/states/build.py. No server or client code, and no
 * router: the page for a wrong address and the one without a network show it too.
 */

const art = (width: number, height: number, small = 320) => ({ width, height, small })
export const STATES = {
  games: art(622, 490),
  search: art(622, 488),
  place: art(622, 620),
  day: art(606, 622, 312),
  teams: art(298, 688, 139),
  card: art(622, 410),
  fund: art(622, 532),
  votes: art(532, 622, 274),
  news: art(622, 566),
  offline: art(622, 552),
  rain: art(544, 622, 280),
  lost: art(622, 404),
}
export type StateId = keyof typeof STATES

const file = (name: string) => `/states/${name}.v1.webp`

/**
 * `size="page"` is a whole page without content: it fills the page under its title on a phone and is a wide panel
 * from there. `small` is one part of a page, in the place of its panel.
 */
export function EmptyState({
  state,
  title,
  kick,
  size = 'page',
  heading: Heading = 'h2',
  id,
  children,
}: {
  state: StateId
  /** One short line, without a full stop. */
  title: ReactNode
  /** Which day or part it is about, when nothing else on the page says it. */
  kick?: ReactNode
  size?: 'page' | 'small'
  /** `h1` when the page has no other title. */
  heading?: 'h1' | 'h2' | 'h3' | 'p'
  id?: string
  /**
   * The one action, a link or a button that wears `.state-btn`, and at most one quiet `.state-link`. None when the
   * viewer may not do it.
   */
  children?: ReactNode
}) {
  const { width, height, small } = STATES[state]
  const page = size === 'page'
  return (
    <div id={id} className="state" data-state={state} data-size={size}>
      <div className="state-field">
        <img
          src={file(state)}
          srcSet={`${file(`${state}-small`)} ${small}w, ${file(state)} ${width}w`}
          sizes={page ? '(max-width: 40em) 74vw, 26rem' : '9rem'}
          width={width}
          height={height}
          alt=""
          loading={page ? 'eager' : 'lazy'}
        />
        <div className="state-words">
          {kick && <p className="state-kick">{kick}</p>}
          <Heading>{title}</Heading>
          {children}
        </div>
      </div>
    </div>
  )
}
