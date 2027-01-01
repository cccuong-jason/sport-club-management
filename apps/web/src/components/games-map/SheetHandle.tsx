'use client'

import { useTranslations } from 'next-intl'
import { useCallback, useRef } from 'react'
import { SNAPS, type Snap, type Stops } from './BottomSheet'

/*
 * The bottom sheet's handle (phones, ADR 0055): drag it, or use it as a button: Enter/Space
 * steps up and wraps to low, the arrow keys go up or down a stop. Its own chunk; the sheet
 * owns the layout and draws a quiet bar of the same height until this arrives.
 */

/** The stop nearest a visible height, nudged by a fast flick. */
export function nearestSnap(visible: number, stops: Stops, velocity = 0): Snap {
  if (velocity < -0.5) return visible > stops.half ? 'full' : 'half'
  if (velocity > 0.5) return visible < stops.half ? 'low' : 'half'
  let best: Snap = 'low'
  for (const s of SNAPS) {
    if (Math.abs(stops[s] - visible) < Math.abs(stops[best] - visible)) best = s
  }
  return best
}

export default function SheetHandle({
  listId,
  snap,
  onSnap,
  visible,
  stops,
  dragging,
  onDrag,
}: {
  listId: string
  snap: Snap
  onSnap: (s: Snap) => void
  /** The sheet's visible height now (its drag position while dragging). */
  visible: number
  stops: Stops
  dragging: boolean
  /** The visible height while dragging, null when the drag ends. */
  onDrag: (px: number | null) => void
}) {
  const t = useTranslations('GamesMap.sheet')
  const start = useRef<{ y: number; visible: number; t: number } | null>(null)

  const step = useCallback(
    (dir: 1 | -1, wrap = false) => {
      const i = SNAPS.indexOf(snap) + dir
      if (i >= SNAPS.length) onSnap(wrap ? 'low' : 'full')
      else onSnap(SNAPS[Math.max(0, i)]!)
    },
    [snap, onSnap],
  )

  return (
    <button
      type="button"
      data-sheet-handle
      aria-label={t('handle')}
      aria-expanded={snap !== 'low'}
      aria-controls={listId}
      aria-description={snap === 'full' ? t('collapse') : t('expand')}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { y: e.clientY, visible, t: e.timeStamp }
      }}
      onPointerMove={(e) => {
        const s = start.current
        if (!s) return
        if (Math.abs(s.y - e.clientY) > 4) {
          onDrag(Math.min(stops.full, Math.max(stops.low * 0.6, s.visible + (s.y - e.clientY))))
        }
      }}
      onPointerUp={(e) => {
        const s = start.current
        start.current = null
        if (!s || !dragging) return
        const velocity = (e.clientY - s.y) / Math.max(1, e.timeStamp - s.t)
        onDrag(null)
        onSnap(nearestSnap(visible, stops, velocity))
      }}
      onPointerCancel={() => {
        start.current = null
        onDrag(null)
      }}
      onClick={() => !dragging && step(1, true)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          step(1)
        } else if (e.key === 'ArrowDown') {
          e.preventDefault()
          step(-1)
        }
      }}
      className="flex h-6 w-full shrink-0 touch-none items-center justify-center outline-none lg:hidden"
    >
      <span aria-hidden className="h-1 w-10 rounded-full bg-faint" />
    </button>
  )
}
