import type { ReactNode } from 'react'
import { Player } from './Player'

/** A page that is not there or failed: the empty kit looks for it, and the ways on. */
export function Lost({
  title,
  body,
  children,
}: {
  title: string
  body: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center" data-lost>
      <Player sport={null} move="look" className="player-large mb-3" />
      <h1 className="page-title">{title}</h1>
      <p className="max-w-prose text-muted-foreground">{body}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2.5">{children}</div>
    </div>
  )
}
