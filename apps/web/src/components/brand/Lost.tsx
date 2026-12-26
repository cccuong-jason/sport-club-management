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
    <div className="flex flex-col items-center gap-3 py-10 text-center" data-lost>
      <Art scene="notFound" className="mb-3" />
      <h1 className="page-title">{title}</h1>
      <p className="max-w-prose text-muted-foreground">{body}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2.5">{children}</div>
    </div>
  )
}
