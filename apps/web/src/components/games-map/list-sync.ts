import { useEffect, type RefObject } from 'react'
import { inBox, type MapBox } from '@/lib/map-box'

/*
 * The list and the map in step (ADR 0055), from the map's own chunk: the list is plain
 * server-rendered rows, and these only mean something once the map is there. A row is an
 * `li[data-row]` with `data-pin-key` (its place's pin) and `data-at` ("lat,lng") when it has a
 * place; a day is a `section[data-day]`.
 *
 * - Outside the map's view a row hides, and a day with no row in view hides (rows with no
 *   place never hide). Nothing hides while the view is not inside the loaded box (`view` null).
 * - Hovering or focusing a row lights its pin; the row of the lit or open pin is lit
 *   (`data-lit`, games-map.css).
 */
export function useListSync(
  list: RefObject<HTMLElement | null>,
  opts: {
    view: MapBox | null
    hoverKey: string | null
    selectedKey: string | null
    onHover: (key: string | null) => void
    /** Changes when the rows do (a new search): the rows are read again. */
    rows: unknown
  },
) {
  const { view, hoverKey, selectedKey, onHover, rows } = opts

  useEffect(() => {
    const root = list.current
    if (!root) return
    for (const day of root.querySelectorAll<HTMLElement>('section[data-day]')) {
      let any = false
      let placed = true
      for (const row of day.querySelectorAll<HTMLElement>('li[data-row]')) {
        const at = row.dataset.at?.split(',').map(Number)
        const shown = !view || !at || inBox(view, { lat: at[0]!, lng: at[1]! })
        row.hidden = !shown
        if (!at) placed = false
        any ||= shown
      }
      day.hidden = placed && !any
    }
  }, [list, view, rows])

  useEffect(() => {
    const root = list.current
    if (!root) return
    for (const row of root.querySelectorAll<HTMLElement>('li[data-pin-key]')) {
      const key = row.dataset.pinKey
      row.toggleAttribute('data-lit', key === hoverKey || key === selectedKey)
    }
  }, [list, hoverKey, selectedKey, rows])

  useEffect(() => {
    const root = list.current
    if (!root) return
    const keyOf = (e: Event) =>
      (e.target as HTMLElement).closest<HTMLElement>('li[data-pin-key]')?.dataset.pinKey ?? null
    const enter = (e: Event) => {
      const key = keyOf(e)
      if (key) onHover(key)
    }
    const leave = (e: Event) => {
      if (keyOf(e)) onHover(null)
    }
    root.addEventListener('mouseover', enter)
    root.addEventListener('mouseout', leave)
    root.addEventListener('focusin', enter)
    root.addEventListener('focusout', leave)
    return () => {
      root.removeEventListener('mouseover', enter)
      root.removeEventListener('mouseout', leave)
      root.removeEventListener('focusin', enter)
      root.removeEventListener('focusout', leave)
    }
  }, [list, onHover])
}
