'use client'

import type { MapPlace } from '@scm/contract'
import { LocateFixed, Search, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { MAP_CITIES, MAP_ZOOM, roundCoord, type LatLng } from '@/lib/games-map'
import { clsx as cn } from 'clsx'

/*
 * The map's search field (ADR 0055): an area (a city from the quick picks, a ward from the
 * official ward list) or a venue by name. No free-text game search: games are found by place,
 * sport and day. An ARIA combobox: arrows move through the options, Enter picks, Escape closes.
 */

export type PlacePick = { centre: LatLng; zoom: number }
export type MapSearchHandle = { openPicker(): void }

type Option = {
  id: string
  label: string
  sub: string
  kind: 'city' | 'ward' | 'venue'
  pick: PlacePick
}

export function MapSearch({
  handleRef,
  mapCentre,
  onPick,
  onNearMe,
  locating,
  trailing,
}: {
  handleRef?: Ref<MapSearchHandle>
  /** Ranks wards and venues near the map's centre (rounded before it leaves the browser). */
  mapCentre: () => LatLng | null
  onPick: (p: PlacePick) => void
  onNearMe: () => void
  locating: boolean
  /** The end of the bar: "create game" on a desktop. */
  trailing?: ReactNode
}) {
  const t = useTranslations('GamesMap.search')
  const tProvinces = useTranslations('SeoPages.provinces')
  const tName = useTranslations('VenueName')
  const cityName = (id: string) =>
    tProvinces.has(id as Parameters<typeof tProvinces>[0])
      ? tProvinces(id as Parameters<typeof tProvinces>[0])
      : id
  // An unnamed directory venue has a generated label (ADR 0040).
  const venueLabel = (p: Extract<MapPlace, { kind: 'venue' }>) =>
    p.name ||
    (p.nameLabel
      ? tName(p.nameLabel.key as Parameters<typeof tName>[0], p.nameLabel.params ?? {})
      : '')
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [places, setPlaces] = useState<MapPlace[] | null>(null)

  useImperativeHandle(
    handleRef,
    () => ({
      openPicker: () => {
        setQ('')
        setOpen(true)
        input.current?.focus()
      },
    }),
    [],
  )

  // Wards and venues for 2+ characters, debounced; stale answers are dropped.
  useEffect(() => {
    const text = q.trim()
    if (text.length < 2) {
      setPlaces(null)
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      const c = mapCentre()
      const qs = new URLSearchParams({ q: text })
      if (c) {
        qs.set('lat', String(roundCoord(c.lat, 2)))
        qs.set('lng', String(roundCoord(c.lng, 2)))
      }
      try {
        const res = await fetch(`/api/games/places?${qs}`, { signal: ctrl.signal })
        if (!res.ok) return setPlaces([])
        const body = (await res.json()) as { items: MapPlace[] }
        setPlaces(body.items)
      } catch {
        // Aborted or offline: keep the last answer.
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [q, mapCentre])

  const options: Option[] =
    q.trim().length < 2
      ? MAP_CITIES.map((c) => ({
          id: `city:${c.id}`,
          label: cityName(c.id),
          sub: t('cities'),
          kind: 'city',
          pick: { centre: c.centre, zoom: MAP_ZOOM.city + 1 },
        }))
      : (places ?? []).map((p) =>
          p.kind === 'ward'
            ? {
                id: `ward:${p.id}`,
                label: p.name,
                sub: `${t('ward')} · ${cityName(p.provinceId)}`,
                kind: 'ward',
                pick: { centre: p.location, zoom: MAP_ZOOM.area + 1 },
              }
            : {
                id: `venue:${p.id}`,
                label: venueLabel(p),
                sub: t('venue'),
                kind: 'venue',
                pick: { centre: p.location, zoom: MAP_ZOOM.place },
              },
        )

  const choose = (o: Option) => {
    setOpen(false)
    setQ(o.kind === 'city' ? '' : o.label)
    onPick(o.pick)
  }
  const listId = `${id}-list`
  const showList = open && (options.length > 0 || (places !== null && q.trim().length >= 2))

  return (
    <div className="relative min-w-0 flex-1">
      {/* One flat row: the field, near me, then (desktop) create. */}
      <div className="flex h-[3.375rem] items-center gap-1 bg-surface pl-3 pr-1">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label={t('label')}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[active] ? `${id}-${active}` : undefined}
          placeholder={t('placeholder')}
          value={q}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => {
            setQ(e.target.value)
            setActive(0)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
              setActive((a) => Math.min(options.length - 1, a + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => Math.max(0, a - 1))
            } else if (e.key === 'Enter' && showList && options[active]) {
              e.preventDefault()
              choose(options[active])
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
          className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button
            type="button"
            aria-label={t('clear')}
            onClick={() => {
              setQ('')
              input.current?.focus()
            }}
            className="grid size-11 shrink-0 place-items-center hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onNearMe}
          aria-busy={locating}
          className="caps inline-flex h-11 shrink-0 items-center gap-1.5 bg-surface-raised px-2.5 text-sm hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <LocateFixed aria-hidden className={cn('size-4', locating && 'animate-pulse')} />
          {t('nearMe')}
        </button>
        {trailing}
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={t('results')}
        hidden={!showList}
        className="absolute inset-x-0 top-14 z-30 max-h-80 overflow-y-auto bg-popover py-1 shadow-float"
      >
        {options.length === 0 && places !== null && (
          <li role="presentation" className="px-3 py-2 text-sm text-muted-foreground">
            {t('none')}
          </li>
        )}
        {options.map((o, i) => (
          <li
            key={o.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o)}
            onMouseEnter={() => setActive(i)}
            className={cn(
              'flex min-h-11 cursor-pointer items-center gap-2 px-3 py-1.5 text-sm',
              i === active && 'bg-surface-raised',
            )}
          >
            <span className="min-w-0 flex-1 truncate font-medium">{o.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{o.sub}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
