'use client'

import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { clsx as cn } from 'clsx'
import '@/styles/games-sheet.css'

/*
 * The list panel (ADR 0055). From 1024px it is a static column beside the map. Below, it is a
 * bottom sheet over the full-screen map with three stops: peek (the header and one compact
 * card, the game nearest or soonest in view), half and full. Drag the handle, or use it as a
 * button: Enter/Space steps up and wraps to peek, the arrow keys go up or down a stop. The list
 * never leaves the accessibility tree: focusing a game in a peeking sheet opens it to half.
 * Fixed looks are in styles/games-sheet.css, which keeps them out of the page's JavaScript.
 */

const SheetHandle = lazy(() => import(/* webpackChunkName: "deck" */ './SheetHandle'))

export const SNAPS = ['peek', 'half', 'full'] as const
export type Snap = (typeof SNAPS)[number]

/** The handle and the one-line header, on every stop. */
const HEAD_PX = 72
/** The peek card's slot (a compact card and its gap), on the peek stop only. */
const PEEK_CARD_PX = 88
/** Visible height of the peeking sheet: handle, header and the peek card. */
export const PEEK_PX = HEAD_PX + PEEK_CARD_PX
/** The peeking sheet over a header of its own height, with or without a peek card. */
export const peekHeight = (headPx = 48, card = true) => 24 + headPx + (card ? PEEK_CARD_PX : 12)
/** Space kept above the full sheet so the search field stays in view. */
const FULL_GAP_PX = 72

export function visibleHeight(
  snap: Snap,
  containerPx: number,
  tall = false,
  peekPx = PEEK_PX,
  /** What the full sheet leaves free above it; negative where it reaches over the map's top. */
  gapPx = FULL_GAP_PX,
): number {
  if (snap === 'peek') return peekPx
  if (snap === 'half') return Math.round(containerPx * (tall ? 0.62 : 0.5))
  return Math.max(PEEK_PX, containerPx - gapPx)
}

export function BottomSheet({
  id,
  snap,
  onSnap,
  label,
  header,
  peek,
  children,
  desktop,
  tall = false,
  cover = false,
  headPx = 48,
  peekPx = PEEK_PX,
  onVisibleChange,
}: {
  id: string
  snap: Snap
  onSnap: (s: Snap) => void
  label: string
  header: ReactNode
  /** The compact card shown while the sheet peeks (phones). */
  peek?: ReactNode
  children: ReactNode
  desktop: boolean
  /** A higher half stop: the rail and the top of a card, under the map's chosen place. */
  tall?: boolean
  /** The full stop also covers what stands above the map, up to the top bar. */
  cover?: boolean
  /** The header's own height and the peeking sheet's (phones), when they are not the usual. */
  headPx?: number
  peekPx?: number
  /** Visible height of the sheet, for the map's padding and floating controls. */
  onVisibleChange?: (px: number) => void
}) {
  const root = useRef<HTMLElement>(null)
  const [containerPx, setContainerPx] = useState(0)
  const [abovePx, setAbovePx] = useState(0)
  const [drag, setDrag] = useState<number | null>(null)

  useEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const measure = () => {
      setContainerPx(parent.clientHeight)
      setAbovePx((parent.previousElementSibling as HTMLElement | null)?.offsetHeight ?? 0)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    measure()
    return () => ro.disconnect()
  }, [])

  const gapPx = cover ? -abovePx : FULL_GAP_PX
  const sheetPx = Math.max(PEEK_PX, containerPx - gapPx)
  const visible = drag ?? visibleHeight(snap, containerPx, tall, peekPx, gapPx)

  useEffect(() => {
    // The map's own part of it: what the sheet covers above the map is no business of the camera.
    if (!desktop && containerPx) onVisibleChange?.(visibleHeight(snap, containerPx, tall, peekPx))
  }, [snap, containerPx, tall, peekPx, desktop, onVisibleChange])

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
      data-cover={(cover && snap === 'full') || undefined}
      className={cn(
        'games-sheet',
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
      <div className="games-sheet-head" style={{ minHeight: headPx }}>
        {header}
      </div>
      {!desktop && snap === 'peek' && peek && <div data-sheet-peek>{peek}</div>}
      <div
        id={`${id}-list`}
        className="deck-scroll"
        style={
          desktop
            ? undefined
            : { maxHeight: Math.max(0, visible - (snap === 'peek' ? peekPx : 24 + headPx)) }
        }
      >
        {children}
      </div>
    </section>
  )
}
