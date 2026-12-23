'use client'

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { clsx as cn } from 'clsx'

/*
 * The list panel (ADR 0055). From 1024px it is a static column beside the map. Below, it is a
 * bottom sheet over the full-screen map with three stops: peek (the header and one compact
 * card, the game nearest or soonest in view), half and full. Drag the handle, or use it as a
 * button: Enter/Space steps up and wraps to peek, the arrow keys go up or down a stop. The list
 * never leaves the accessibility tree: focusing a game in a peeking sheet opens it to half.
 */

const SheetHandle = lazy(() => import('./SheetHandle'))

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

export function visibleHeight(snap: Snap, containerPx: number, tall = false): number {
  if (snap === 'peek') return PEEK_PX
  if (snap === 'half') return Math.round(containerPx * (tall ? 0.62 : 0.5))
  return Math.max(PEEK_PX, containerPx - FULL_GAP_PX)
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
  tall = false,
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
  /** A higher half stop: the rail and the top of a card, under the map's chosen place. */
  tall?: boolean
  /** Visible height of the sheet, for the map's padding and floating controls. */
  onVisibleChange?: (px: number) => void
}) {
  const root = useRef<HTMLElement>(null)
  const [containerPx, setContainerPx] = useState(0)
  const [drag, setDrag] = useState<number | null>(null)

  useEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const ro = new ResizeObserver(() => setContainerPx(parent.clientHeight))
    ro.observe(parent)
    setContainerPx(parent.clientHeight)
    return () => ro.disconnect()
  }, [])

  const sheetPx = Math.max(PEEK_PX, containerPx - FULL_GAP_PX)
  const visible = drag ?? visibleHeight(snap, containerPx, tall)

  useEffect(() => {
    if (!desktop && containerPx) onVisibleChange?.(visibleHeight(snap, containerPx, tall))
  }, [snap, containerPx, tall, desktop, onVisibleChange])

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
        'absolute inset-x-0 bottom-0 z-20 flex h-[160px] min-h-0 flex-col rounded-t-[2.125rem] bg-background shadow-float',
        'lg:relative lg:inset-auto lg:h-full lg:w-[25rem] lg:shrink-0 lg:rounded-none lg:shadow-none xl:w-[28.25rem]',
        !desktop && drag === null && 'transition-transform duration-base ease-out',
      )}
    >
      {/* The handle's drag and keys: phones only, their own chunk (a quiet bar until then). */}
      {desktop ? null : (
        <Suspense fallback={<span aria-hidden className="block h-6 shrink-0" />}>
          <SheetHandle
            listId={`${id}-list`}
            snap={snap}
            onSnap={onSnap}
            label={handleLabel}
            visible={visible}
            containerPx={containerPx}
            maxPx={sheetPx}
            dragging={drag !== null}
            onDrag={setDrag}
          />
        </Suspense>
      )}
      {/* Below 1024px handle + header (+ the peek card while peeking) are exactly the space
          above the list, so the list gets the rest of the visible sheet and every game can
          scroll into view. */}
      <div className="h-12 shrink-0 px-4 lg:h-[4.125rem] lg:px-0 lg:pb-2">{header}</div>
      {!desktop && snap === 'peek' && (
        <div data-sheet-peek className="h-[88px] shrink-0 px-4 pb-3 pt-1 lg:hidden">
          {peek}
        </div>
      )}
      <div
        id={`${id}-list`}
        className="deck-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:-mx-2 lg:px-2"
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
