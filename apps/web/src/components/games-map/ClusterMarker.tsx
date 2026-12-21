'use client'

import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { SportIcon } from '@/components/icons/Icon'
import { TrustMark, type TrustKey } from '@/components/match/parts'
import { CLUSTER_DISCS, clusterPillWidth, FAN_MAX, fanOffset } from '@/lib/map-clusters'
import type { SportCount } from '@/lib/map-clusters'
import { cn } from '@/lib/utils'
import { sportBg } from './sport-style'

/*
 * A cluster on the Games map (ADR 0055): a night pill with the top sports' discs and the total
 * in LED digits. When its places cannot be told apart by zooming (one block), it fans them out:
 * the pill turns into a close button and the places spring out on a circle, each a sport disc,
 * with a details chip for the one under the pointer or focus. CSS transitions only; with
 * reduced motion the fan opens at once.
 */

export type FanPlace = {
  key: string
  /** The place's full label (venue, games, next kick-off), as on its pin. */
  label: string
  venueName: string
  /** The venue's trust mark, if it has one (as on the cards). */
  trust: TrustKey | null
  sport: string
  count: number
  /** Next kick-off as "HH:mm", for the LED. */
  time: string
  /** "Today", "Tue 24/12": the kick-off's day. */
  day: string
}

/** The details chip of a fanned-out place: name, trust, next kick-off, games. */
export function FanChip({ place, className }: { place: FanPlace; className?: string }) {
  const t = useTranslations('GamesMap')
  const tMatch = useTranslations('Match')
  return (
    <span
      aria-hidden
      // A small night card: its LED housing is card art (DESIGN.md 5.1).
      data-card-art
      className={cn(
        'scm-popup flex max-w-[18rem] flex-col gap-1 rounded-lg bg-night px-2.5 py-1.5 text-xs text-night-text',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-1">
        <span className="fl-caps truncate tracking-[0.06em]">{place.venueName}</span>
        {place.trust && (
          <TrustMark
            trust={place.trust}
            label={tMatch(`venueTrust.${place.trust}`)}
            className="size-3.5"
          />
        )}
      </span>
      <span className="flex items-center gap-2">
        <span className="fl-led shrink-0 px-1.5 py-0.5">
          <span className="fl-led-digits relative text-sm">{place.time}</span>
        </span>
        <span className="whitespace-nowrap text-night-muted">
          {place.day} · {t('cluster.games', { count: place.count })}
        </span>
      </span>
    </span>
  )
}

type Props = {
  total: number
  sports: SportCount[]
  places: FanPlace[]
  label: string
  closing: boolean
  fits: boolean
  open: boolean
  /** Phones: 44 px discs on a wider circle, the chip drawn by the map above the sheet. */
  phone: boolean
  onActivate: () => void
  onClose: () => void
  onPick: (key: string) => void
  /** Phones: the place the chip is about (the map draws it). */
  onChip: (place: FanPlace | null) => void
}

export function ClusterMarker(p: Props) {
  const t = useTranslations('GamesMap')
  const fanId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const discs = useRef<(HTMLButtonElement | null)[]>([])
  const wrap = useRef<HTMLDivElement>(null)
  // `shown` trails `open` by a frame so the discs start from the centre and spring out.
  const [shown, setShown] = useState(false)
  const [page, setPage] = useState(0)
  const [chip, setChip] = useState<FanPlace | null>(null)
  const [active, setActive] = useState(0)

  // With reduced motion the places are out in the same frame the fan opens.
  const still =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const out = p.open && (shown || still)
  const size = p.phone ? 44 : 36
  const radius = p.phone ? 84 : 74
  const paged = p.places.length > FAN_MAX
  const perPage = paged ? FAN_MAX - 1 : FAN_MAX
  const pages = Math.ceil(p.places.length / perPage)
  const visible = p.places.slice(page * perPage, page * perPage + perPage)
  const slots = visible.length + (paged ? 1 : 0)

  const wasOpen = useRef(false)
  useEffect(() => {
    const closed = wasOpen.current && !p.open
    wasOpen.current = p.open
    if (!p.open) {
      setShown(false)
      setChip(null)
      setPage(0)
      setActive(0)
      // Closing from inside the fan (Esc, the close button) hands focus back to the cluster.
      // (A hidden disc may already have dropped focus to the body.)
      const at = document.activeElement
      if (closed && (wrap.current?.contains(at) || at === document.body)) button.current?.focus()
      return
    }
    const id = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(id)
  }, [p.open])

  // The first disc takes focus when the fan opens (and after paging, the pager keeps it).
  useEffect(() => {
    if (p.open && shown) discs.current[active]?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.open, shown])

  useEffect(() => {
    if (p.phone) p.onChip(p.open ? chip : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chip, p.open, p.phone])

  // A native listener: MapLibre's keyboard handler on the map container pans on arrow keys,
  // and it sees the event before React's root listener could stop it.
  const onKey = (e: globalThis.KeyboardEvent) => {
    if (!p.open) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      p.onClose()
      return
    }
    const move: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowDown: active + 1,
      ArrowLeft: active - 1,
      ArrowUp: active - 1,
      Home: 0,
      End: slots - 1,
    }
    const to = move[e.key]
    if (to === undefined) return
    e.preventDefault()
    e.stopPropagation()
    const i = (to + slots) % slots
    setActive(i)
    discs.current[i]?.focus({ preventScroll: true })
  }

  const keyRef = useRef(onKey)
  keyRef.current = onKey
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const listen = (e: globalThis.KeyboardEvent) => keyRef.current(e)
    el.addEventListener('keydown', listen)
    return () => el.removeEventListener('keydown', listen)
  }, [])

  const top = p.sports.slice(0, CLUSTER_DISCS)
  const pillW = clusterPillWidth(p.sports.length, p.total)
  const spring = (i: number): CSSProperties => ({
    transitionDelay: out ? `${i * 24}ms` : '0ms',
  })

  return (
    <div ref={wrap} className="relative grid place-items-center">
      {p.closing && !p.open && (
        <span
          aria-hidden
          className="scm-pin-pulse pointer-events-none absolute -inset-1.5 rounded-full ring-2 ring-sticker-sun"
        />
      )}
      <button
        ref={button}
        type="button"
        aria-label={p.label}
        aria-expanded={p.open}
        aria-controls={fanId}
        onClick={(e) => {
          e.stopPropagation()
          if (p.open) p.onClose()
          else p.onActivate()
        }}
        style={{ width: p.open ? size : pillW, height: p.open ? size : 40 }}
        className={cn(
          'scm-cluster relative z-[1] flex items-center overflow-hidden outline-none transition-[width,height] duration-200 ease-out motion-reduce:transition-none',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          p.open ? 'justify-center' : 'gap-1.5 pl-1 pr-3',
          p.fits && !p.open && 'scm-cluster-fit',
        )}
      >
        {p.open ? (
          <X aria-hidden className="size-5 shrink-0 text-night-text" />
        ) : (
          <>
            <span aria-hidden className="flex shrink-0">
              {top.map((s, i) => (
                <span
                  key={s.sport}
                  className={cn(
                    'grid size-7 place-items-center rounded-full text-white ring-2 ring-night-raised',
                    sportBg(s.sport),
                    i > 0 && '-ml-2.5',
                  )}
                  style={{ zIndex: CLUSTER_DISCS - i }}
                >
                  <SportIcon sport={s.sport} className="size-4" />
                </span>
              ))}
            </span>
            <span className="fl-led-digits shrink-0 text-xl leading-none">{p.total}</span>
          </>
        )}
      </button>

      <div
        id={fanId}
        role="group"
        aria-label={t('cluster.fan')}
        hidden={!p.open}
        className="absolute left-1/2 top-1/2"
      >
        {Array.from({ length: slots }, (_, i) => {
          const at = fanOffset(i, slots, radius)
          const angle = (Math.atan2(at.y, at.x) * 180) / Math.PI
          return (
            <span
              key={`spoke-${i}`}
              aria-hidden
              style={{
                width: radius - size / 2,
                transform: `rotate(${angle}deg) scaleX(${out ? 1 : 0})`,
                ...spring(i),
              }}
              className="absolute left-0 top-0 h-px origin-left bg-night-muted/50 transition-transform duration-200 ease-out motion-reduce:transition-none"
            />
          )
        })}
        {visible.map((place, i) => {
          const at = fanOffset(i, slots, radius)
          return (
            <button
              key={place.key}
              ref={(el) => {
                discs.current[i] = el
              }}
              type="button"
              aria-label={place.label}
              tabIndex={i === active ? 0 : -1}
              onClick={(e) => {
                e.stopPropagation()
                p.onPick(place.key)
              }}
              onMouseEnter={() => setChip(place)}
              onMouseLeave={() => setChip((c) => (c?.key === place.key ? null : c))}
              onFocus={() => {
                setActive(i)
                setChip(place)
              }}
              style={{
                width: size,
                height: size,
                marginLeft: -size / 2,
                marginTop: -size / 2,
                transform: out
                  ? `translate(${at.x}px, ${at.y}px) scale(1)`
                  : 'translate(0, 0) scale(0.3)',
                opacity: out ? 1 : 0,
                ...spring(i),
              }}
              className={cn(
                'scm-fan-disc absolute left-0 top-0 grid place-items-center rounded-full text-white ring-2 ring-night',
                'outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-beam',
                sportBg(place.sport),
              )}
            >
              <SportIcon sport={place.sport} className={p.phone ? 'size-6' : 'size-5'} />
              {place.count > 1 && (
                <span
                  aria-hidden
                  className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-night px-1 font-led text-[0.6875rem] leading-none text-night-text ring-1 ring-night-muted/40"
                >
                  {place.count}
                </span>
              )}
            </button>
          )
        })}
        {paged &&
          (() => {
            const i = slots - 1
            const at = fanOffset(i, slots, radius)
            return (
              <button
                key="more"
                ref={(el) => {
                  discs.current[i] = el
                }}
                type="button"
                aria-label={t('cluster.more', { page: page + 1, pages })}
                tabIndex={i === active ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation()
                  setPage((n) => (n + 1) % pages)
                }}
                onFocus={() => {
                  setActive(i)
                  setChip(null)
                }}
                style={{
                  width: size,
                  height: size,
                  marginLeft: -size / 2,
                  marginTop: -size / 2,
                  transform: out
                    ? `translate(${at.x}px, ${at.y}px) scale(1)`
                    : 'translate(0, 0) scale(0.3)',
                  opacity: out ? 1 : 0,
                  ...spring(i),
                }}
                className="scm-fan-disc absolute left-0 top-0 grid place-items-center rounded-full bg-night-raised text-night-text outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-beam"
              >
                <span aria-hidden className="fl-caps text-[0.5625rem] leading-tight">
                  {t('cluster.moreShort')}
                </span>
              </button>
            )
          })()}
      </div>
      {!p.phone && chip && p.open && (
        // Under the circle, clear of the bottom disc.
        <span
          className="pointer-events-none absolute left-1/2 w-max -translate-x-1/2"
          style={{ top: `calc(50% + ${radius + size / 2 + 10}px)` }}
        >
          <FanChip place={chip} />
        </span>
      )}
    </div>
  )
}
