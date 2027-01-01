'use client'

import { lazy, Suspense, useEffect, useRef, useState } from 'react'

// MapLibre is far bigger than the page: it loads only when the map is about to be seen.
const VenueMapCanvas = lazy(() =>
  import('./VenueMapCanvas').catch(() => ({
    // Offline: the address and the directions link still stand.
    default: (_: { lat: number; lng: number; sport: string }) => <></>,
  })),
)

/**
 * Where a game is played: a still map (a group, not an image: its credits are links) with the sport's ball on the venue. A picture only: the
 * address and the directions link beside it say the same in words.
 */
export function VenueMap(props: { lat: number; lng: number; sport: string; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), {
      rootMargin: '200px',
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={box} role="group" aria-label={props.label} className="venue-map">
      {near && (
        <Suspense fallback={null}>
          <VenueMapCanvas {...props} />
        </Suspense>
      )}
    </div>
  )
}
