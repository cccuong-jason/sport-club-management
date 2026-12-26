import type { AreaMark as Mark } from '@scm/contract'
import { clsx } from 'clsx'

/**
 * An area's real shape, small, in the text colour (ADR 0067). Decoration: its name is beside it. An
 * area whose outline we do not have keeps the room and shows nothing, never a made-up shape.
 */
export function AreaMark({ mark, className }: { mark: Mark | null; className?: string }) {
  return (
    <svg
      viewBox={mark ? `0 0 ${mark.width} ${mark.height}` : '0 0 1 1'}
      aria-hidden
      focusable="false"
      className={clsx('area-mark', className)}
    >
      {mark && <path d={mark.path} />}
    </svg>
  )
}
