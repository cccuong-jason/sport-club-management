'use client'

import { useEffect, useRef } from 'react'

/** The still picture is already up: a film that is not ready this soon stays away. */
const READY_WITHIN_MS = 2500

type Connection = { saveData?: boolean; effectiveType?: string }

/** Once per page load: coming back to Home does not roll the ball again. */
let played = false

/**
 * The ball rolling in over the still picture (1.4 s, muted, decoration). It asks for nothing
 * until the page has loaded, and never on reduced motion, data saving or a slow connection; the
 * film ends on the still picture and fades away.
 */
export function RollIn({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    const hero = video?.closest<HTMLElement>('[data-hero]')
    const net = (navigator as Navigator & { connection?: Connection }).connection
    if (
      !video ||
      !hero ||
      played ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      net?.saveData ||
      (net?.effectiveType && net.effectiveType !== '4g')
    )
      return
    played = true
    let deadline = 0
    const stop = () => {
      clearTimeout(deadline)
      delete hero.dataset.rolling
    }
    const play = () => {
      clearTimeout(deadline)
      video.play().then(() => (hero.dataset.rolling = ''), stop)
    }
    const load = () => {
      // The element starts with preload="none", which would keep even this from being fetched.
      video.preload = 'auto'
      video.src = src
      deadline = window.setTimeout(() => {
        video.removeEventListener('canplaythrough', play)
        video.removeAttribute('src')
        video.load()
      }, READY_WITHIN_MS)
    }
    video.addEventListener('canplaythrough', play, { once: true })
    video.addEventListener('ended', stop)
    video.addEventListener('error', stop)
    if (document.readyState === 'complete') load()
    else window.addEventListener('load', load, { once: true })
    return () => {
      window.removeEventListener('load', load)
      video.removeEventListener('canplaythrough', play)
      stop()
    }
  }, [src])
  return <video ref={ref} muted playsInline preload="none" aria-hidden tabIndex={-1} />
}
