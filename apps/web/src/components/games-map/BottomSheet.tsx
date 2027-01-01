'use client'

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clsx as cn } from 'clsx'
import '@/styles/games-sheet.css'

/*
 * The list panel (ADR 0055). From 1024px it floats at the map's right side. Below, it is a sheet over the
 * full-screen map with three stops: low (its header), half (the days and the first game; how it opens) and
 * full (up to the search field). Drag the handle, or use it as a button: Enter/Space steps up and wraps to
 * low, the arrow keys go up or down a stop. The list never leaves the accessibility tree: focusing a game
 * in a low sheet opens it to half. Fixed looks are in styles/games-sheet.css.
 */

const SheetHandle = lazy(() => import(/* webpackChunkName: "deck" */ './SheetHandle'))

export const SNAPS = ['low', 'half', 'full'] as const
export type Snap = (typeof SNAPS)[number]
export type Stops = Record<Snap, number>

/** The header's height over the map's view. */
export const HEAD_PX = 48
/** Space kept above the full sheet: the search field stays in view. */
const FULL_GAP_PX = 76

/**
 * How much of the sheet shows at each stop. `headPx` is the header's height; `tall` is the least share of
 * the map's view a higher half takes: an opened game under its place, or an empty list with its way on. Sizes grow with the reader's text (`rem`, 16 usually).
 */
export function sheetStops(containerPx: number, headPx = HEAD_PX, tall = 0, rem = 16): Stops {
  const full = Math.max(240, containerPx - FULL_GAP_PX)
  const px = (n: number) => Math.min(full, Math.round((n * rem) / 16))
  return {
    low: px(24 + headPx + 8),
    // The days, and one game.
    half: Math.max(px(24 + headPx + 150), Math.round(containerPx * tall)),
    full,
  }
}

export function BottomSheet({
  id,
  snap,
  onSnap,
  label,
  header,
  children,
  desktop,
  tall = 0,
  headPx = HEAD_PX,
  onVisibleChange,
}: {
  id: string
  snap: Snap
  onSnap: (s: Snap) => void
  label: string
  header: ReactNode
  children: ReactNode
  desktop: boolean
  tall?: number
  /** The header's own height, when it is not the usual. */
  headPx?: number
  /** Visible height of the sheet, for the map's padding and floating controls. */
  onVisibleChange?: (px: number) => void
}) {
  const root = useRef<HTMLElement>(null)
  const [containerPx, setContainerPx] = useState(0)
  const [rem, setRem] = useState(16)
  const [drag, setDrag] = useState<number | null>(null)

  useEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const measure = () => {
      setContainerPx(parent.clientHeight)
      setRem(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    measure()
    return () => ro.disconnect()
  }, [])

  const stops = useMemo(
    () => sheetStops(containerPx, headPx, tall, rem),
    [containerPx, headPx, tall, rem],
  )
  const visible = drag ?? stops[snap]

  useEffect(() => {
    if (!desktop && containerPx) onVisibleChange?.(stops[snap])
  }, [snap, containerPx, stops, desktop, onVisibleChange])

  return (
    <section
      ref={root}
      id={id}
      aria-label={label}
      onFocusCapture={(e) => {
        // Only the list opens it: the handle and the header work in place.
        if (!desktop && snap === 'low' && (e.target as HTMLElement).closest(`#${id}-list`)) {
          onSnap('half')
        }
      }}
      style={
        desktop || !containerPx
          ? undefined
          : { height: stops.full, transform: `translateY(${stops.full - visible}px)` }
      }
      // The classes alone give the right layout before hydration (the half stop below 1024px, a
      // panel from 1024px); the inline style takes over on phones once measured.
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
            stops={stops}
            dragging={drag !== null}
            onDrag={setDrag}
          />
        </Suspense>
      )}
      {/* The list gets the rest of the visible sheet, so every game can scroll into view. */}
      <div className="games-sheet-head">{header}</div>
      <div
        id={`${id}-list`}
        className="deck-scroll"
        style={
          desktop || !containerPx
            ? undefined
            : { marginBottom: Math.max(0, stops.full - Math.max(visible, stops.low)) }
        }
      >
        {children}
      </div>
    </section>
  )
}
