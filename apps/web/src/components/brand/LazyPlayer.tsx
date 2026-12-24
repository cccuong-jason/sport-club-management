'use client'

import { lazy, Suspense, type ComponentProps } from 'react'
import type { Player as DrawnPlayer } from './Player'

type PlayerType = typeof DrawnPlayer

/*
 * A player for client screens that seldom show one (the error page, an empty bell): the drawing
 * waits in its own chunk, and when even that fails (offline) the words beside it are enough.
 */
const Player = lazy<PlayerType>(() =>
  import('./Player').then(
    (m) => ({ default: m.Player }),
    () => ({ default: (() => null) as unknown as PlayerType }),
  ),
)

export function LazyPlayer(props: ComponentProps<PlayerType>) {
  return (
    <div className={props.className}>
      <Suspense>
        <Player {...props} className="h-full" />
      </Suspense>
    </div>
  )
}
