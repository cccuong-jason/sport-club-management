'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { clsx as cn } from 'clsx'

/*
 * The list panel (ADR 0055). From 1024px it is a static column beside the map. Below, it is a
 * bottom sheet over the full-screen map with three stops: peek (the header and one compact
 * card, the game nearest or soonest in view), half and full. Drag the handle, or use it as a
 * button: Enter/Space steps up and wraps to peek, the arrow keys go up or down a stop. The list
 * never leaves the accessibility tree: focusing a game in a peeking sheet opens it to half.
 */

export const SNAPS = ['peek', 'half', 'full'] as const
export type Snap = (typeof SNAPS)[number]

/** The handle and the one-line header, on every stop. */
const HEAD_PX = 72
/** The peek card's slot (a compact card and its gap), on the peek stop only. */
const PEEK_CARD_PX = 88
/** Visible height of the peeking sheet: handle, header and the peek card. */
export const PEEK_PX = HEAD_PX + PEEK_CARD_PX
/** Space kept above the full sheet so the search field stays in view. */
const FULL_GAP_PX = 72

export function visibleHeight(snap: Snap, containerPx: number): number {
  if (snap === 'peek') return PEEK_PX
  if (snap === 'half') return Math.round(containerPx * 0.5)
  return Math.max(PEEK_PX, containerPx - FULL_GAP_PX)
}

/** The stop nearest a visible height, nudged by a fast flick. */
export function nearestSnap(visible: number, containerPx: number, velocity = 0): Snap {
  if (velocity < -0.5) return visible > visibleHeight('half', containerPx) ? 'full' : 'half'
  if (velocity > 0.5) return visible < visibleHeight('half', containerPx) ? 'peek' : 'half'
  let best: Snap = 'peek'
  for (const s of SNAPS) {
    if (
      Math.abs(visibleHeight(s, containerPx) - visible) <
      Math.abs(visibleHeight(best, containerPx) - visible)
    ) {
      best = s
    }
  }
  return best
}

export function BottomSheet({
  id,
  snap,
  onSnap,
  label,
  handleLabel,
  header,
  peek,
  children,
  desktop,
  onVisibleChange,
}: {
  id: string
  snap: Snap
  onSnap: (s: Snap) => void
  label: string
  handleLabel: { expand: string; collapse: string; name: string }
  header: ReactNode
  /** The compact card shown while the sheet peeks (phones). */
  peek?: ReactNode
  children: ReactNode
  desktop: boolean
  /** Visible height of the sheet, for the map's padding and floating controls. */
  onVisibleChange?: (px: number) => void
}) {
  const root = useRef<HTMLElement>(null)
  const [containerPx, setContainerPx] = useState(0)
  const [drag, setDrag] = useState<number | null>(null)
  const start = useRef<{ y: number; visible: number; t: number } | null>(null)

  useEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const ro = new ResizeObserver(() => setContainerPx(parent.clientHeight))
    ro.observe(parent)
    setContainerPx(parent.clientHeight)
    return () => ro.disconnect()
  }, [])

  const sheetPx = Math.max(PEEK_PX, containerPx - FULL_GAP_PX)
  const visible = drag ?? visibleHeight(snap, containerPx)

  useEffect(() => {
    if (!desktop && containerPx) onVisibleChange?.(visibleHeight(snap, containerPx))
  }, [snap, containerPx, desktop, onVisibleChange])

  const step = useCallback(
    (dir: 1 | -1, wrap = false) => {
      const i = SNAPS.indexOf(snap) + dir
      if (i >= SNAPS.length) onSnap(wrap ? 'peek' : 'full')
      else onSnap(SNAPS[Math.max(0, i)]!)
    },
    [snap, onSnap],
  )

  const onPointerDown = (e: React.PointerEvent) => {
    if (desktop) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    start.current = { y: e.clientY, visible, t: e.timeStamp }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return
    const next = start.current.visible + (start.current.y - e.clientY)
    if (Math.abs(start.current.y - e.clientY) > 4) {
      setDrag(Math.min(sheetPx, Math.max(PEEK_PX * 0.6, next)))
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current
    start.current = null
    if (!s || drag === null) return
    const dt = Math.max(1, e.timeStamp - s.t)
    const velocity = (e.clientY - s.y) / dt
    setDrag(null)
    onSnap(nearestSnap(drag, containerPx, velocity))
  }

  return (
    <section
      ref={root}
      id={id}
      aria-label={label}
      onFocusCapture={(e) => {
        // Only the list opens it: the handle, the header and the peek card work in place.
        if (!desktop && snap === 'peek' && (e.target as HTMLElement).closest(`#${id}-list`)) {
          onSnap('half')
        }
      }}
      style={
        desktop ? undefined : { height: sheetPx, transform: `translateY(${sheetPx - visible}px)` }
      }
      // The classes alone give the right layout before hydration (a peeking sheet below 1024px,
      // a column from 1024px); the inline style takes over on phones once measured.
      className={cn(
        'absolute inset-x-0 bottom-0 z-20 flex h-[160px] min-h-0 flex-col rounded-t-card bg-background shadow-float',
        'lg:relative lg:inset-auto lg:h-full lg:w-[26rem] lg:shrink-0 lg:rounded-none lg:shadow-none xl:w-[31rem]',
        !desktop && drag === null && 'transition-transform duration-base ease-out',
      )}
    >
      {
        <button
          type="button"
          data-sheet-handle
          aria-label={handleLabel.name}
          aria-expanded={snap !== 'peek'}
          aria-controls={`${id}-list`}
          aria-description={snap === 'full' ? handleLabel.collapse : handleLabel.expand}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            start.current = null
            setDrag(null)
          }}
          onClick={() => drag === null && step(1, true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              step(1)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              step(-1)
            }
          }}
          className="flex h-6 w-full shrink-0 touch-none lg:hidden items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span aria-hidden className="h-1 w-10 rounded-full bg-muted-foreground/50" />
        </button>
      }
      {/* Below 1024px handle + header (+ the peek card while peeking) are exactly the space
          above the list, so the list gets the rest of the visible sheet and every game can
          scroll into view. */}
      <div className="h-12 shrink-0 px-4 lg:h-auto lg:pb-3 lg:pt-4">{header}</div>
      {!desktop && snap === 'peek' && (
        <div data-sheet-peek className="h-[88px] shrink-0 px-4 pb-3 pt-1 lg:hidden">
          {peek}
        </div>
      )}
      <div
        id={`${id}-list`}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        style={
          desktop
            ? undefined
            : { maxHeight: Math.max(0, visible - (snap === 'peek' ? PEEK_PX : HEAD_PX)) }
        }
      >
        {children}
      </div>
    </section>
  )
}
