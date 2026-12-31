'use client'

import type { MapPlace } from '@scm/contract'
import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { areasOf, fold, type AreaTile } from '@/lib/area-outline'
import {
  boxCentre,
  fetchBox,
  MAP_CITIES,
  MAP_ZOOM,
  pickAt,
  roundCoord,
  type LatLng,
  type MapBox,
  type PlacePick,
} from '@/lib/games-map'
import { clsx as cn } from 'clsx'

/*
 * The map's search field (ADR 0055): an area (a city or province, a ward or
 * commune from the official list, chosen by its code: ADR 0067) or a venue by name. No free-text game search: games are found by place,
 * sport and day. An ARIA combobox: arrows move through the options, Enter picks, Escape closes.
 */

export type MapSearchHandle = { openPicker(): void }

type Option = {
  id: string
  label: string
  sub: string
  kind: 'pick' | 'city' | 'ward' | 'venue'
  /** An area's code, or where to look for a venue (and for an area there is no map of yet). */
  code?: string | null
  pick?: PlacePick
}

/** The API's largest box. */
const MAX_BOX_DEG = 2

export default function MapSearch({
  handleRef,
  mapView,
  area,
  onArea,
  onBox,
  onPicker,
  onPick,
  onNearMe,
  locating,
}: {
  handleRef?: Ref<MapSearchHandle>
  /** Ranks wards and venues near the map's centre (rounded before it leaves the browser). */
  mapView: () => MapBox | null
  /** The chosen area: the field says its name, and clearing it searches the box in view. */
  area: { code: string; label: string } | null
  onArea: (code: string) => void
  onBox: (box: MapBox) => void
  /** Opens the areas with their shapes. */
  onPicker: () => void
  onPick: (p: PlacePick) => void
  onNearMe: () => void
  locating: boolean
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
  const chosen = area?.label ?? ''
  const [q, setQ] = useState(chosen)
  useEffect(() => setQ(chosen), [chosen])
  // The chosen area's own name is no search.
  const text = q === chosen ? '' : q.trim()
  const [provinces, setProvinces] = useState<AreaTile[]>([])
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
    if (text.length < 2) {
      setPlaces(null)
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      const view = mapView()
      const c: LatLng | null = view && boxCentre(view)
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
    // The view is read when the search runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const codeOf = (id: string) => provinces.find((p) => p.provinceId === id)?.code
  const options: Option[] =
    text.length < 2
      ? [
          { id: 'pick', label: t('pick'), sub: '', kind: 'pick' },
          ...MAP_CITIES.map((c): Option => ({
            id: `city:${c.id}`,
            label: cityName(c.id),
            sub: t('cities'),
            kind: 'city',
            code: codeOf(c.id),
            pick: pickAt(c.centre, MAP_ZOOM.city + 1),
          })),
        ]
      : [
          ...provinces
            .filter((p) => fold(cityName(p.provinceId)).includes(fold(text)))
            .map((p): Option => ({
              id: `city:${p.provinceId}`,
              label: cityName(p.provinceId),
              sub: t('province'),
              kind: 'city',
              code: p.code,
            })),
          ...(places ?? []).map((p): Option =>
            p.kind === 'ward'
              ? {
                  id: `ward:${p.id}`,
                  label: p.name,
                  sub: cityName(p.provinceId),
                  kind: 'ward',
                  code: p.code,
                  pick: pickAt(p.location, MAP_ZOOM.area + 1),
                }
              : {
                  id: `venue:${p.id}`,
                  label: venueLabel(p),
                  sub: t('venue'),
                  kind: 'venue',
                  pick: pickAt(p.location, MAP_ZOOM.place),
                },
          ),
        ]

  const choose = (o: Option) => {
    setOpen(false)
    if (o.kind === 'pick') return onPicker()
    if (o.code) {
      // The field says its name once the page has it.
      setQ(chosen)
      input.current?.blur()
      return onArea(o.code)
    }
    if (o.kind === 'city') {
      setQ('')
      // Chosen before the list of areas has arrived: its code is waited for.
      void areasOf().then((list) => {
        const code = list?.find((p) => `city:${p.provinceId}` === o.id)?.code
        if (code) onArea(code)
        else if (o.pick) onPick(o.pick)
      })
      return
    }
    setQ(o.label)
    if (o.pick) onPick(o.pick)
  }
  const listId = `${id}-list`
  const showList = open && (options.length > 0 || (places !== null && text.length >= 2))

  return (
    <div className="relative min-w-0 flex-1">
      {/* One row: the field and near me. */}
      <div className="flex h-[3.25rem] items-center gap-1 rounded-lg bg-surface pl-4 pr-1 shadow-float">
        <Icon name="search" className="size-4 shrink-0 text-muted-foreground" />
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
          onFocus={(e) => {
            setOpen(true)
            // Typing over a chosen area's name replaces it.
            if (area) e.target.select()
            if (provinces.length === 0) void areasOf().then((list) => setProvinces(list ?? []))
          }}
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
          className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button
            type="button"
            aria-label={t(q === chosen ? 'clearArea' : 'clear')}
            onClick={() => {
              const view = mapView()
              // What is in view stays, as the box to search; a whole city is cut to the most a box may be.
              if (area && q === chosen && view) return onBox(fetchBox(view, MAX_BOX_DEG, 0))
              setQ(chosen)
              input.current?.focus()
            }}
            className="grid size-11 shrink-0 place-items-center hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Icon name="close" className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onNearMe}
          aria-busy={locating}
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-surface-raised px-3 text-sm font-semibold hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Icon name="nearMe" className={cn('size-4', locating && 'animate-pulse')} />
          {t('nearMe')}
        </button>
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={t('results')}
        hidden={!showList}
        className="absolute inset-x-0 top-14 z-30 max-h-80 overflow-y-auto rounded-lg bg-popover py-1 shadow-float"
      >
        {text.length >= 2 && options.length === 0 && places !== null && (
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
            <span className="info-label shrink-0 text-muted-foreground">{o.sub}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
