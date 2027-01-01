import type { ReactNode } from 'react'
import { Art } from '@/components/art/Art'

/** A page that is not there or failed: the ball is up on the floodlight, and the ways on. */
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
    <div className="panel lost" data-lost>
      <Art scene="notFound" className="mb-3" />
      <h1 className="page-title">{title}</h1>
      <p className="panel-text">{body}</p>
      <div className="lost-ways">{children}</div>
    </div>
  )
}
