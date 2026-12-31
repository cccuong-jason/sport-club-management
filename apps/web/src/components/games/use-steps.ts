'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * The steps of a form in the browser's history (`?step=2`), so its back button walks them. The address
 * without a step is the door: arriving there means leaving. The form keeps its answers in memory, so an
 * address from before a reload opens the first step.
 */

type Place = { step: number; editing: boolean }

function placeNow(): Place | null {
  const q = new URLSearchParams(location.search)
  const n = Number(q.get('step'))
  return Number.isInteger(n) && n > 0 ? { step: n - 1, editing: q.has('edit') } : null
}
function address(to: Place | null): string {
  const q = new URLSearchParams(location.search)
  q.delete('step')
  q.delete('edit')
  if (to) q.set('step', String(to.step + 1))
  if (to?.editing) q.set('edit', '1')
  return location.pathname + (q.size ? `?${q}` : '')
}
const push = (to: Place) => history.pushState(null, '', address(to))

export function useSteps({
  dirty,
  onDoor,
}: {
  /** Something was said that leaving would lose. */
  dirty: boolean
  /** They went back past the first step with something to lose. */
  onDoor: () => void
}) {
  const [place, setPlace] = useState<Place>({ step: 0, editing: false })
  const now = useRef(place)
  now.current = place
  const reached = useRef(0)
  const live = useRef({ dirty, onDoor })
  live.current = { dirty, onDoor }

  useEffect(() => {
    if (placeNow()) history.replaceState(null, '', address(null))
    const onPop = () => {
      const to = placeNow()
      if (to) return setPlace({ ...to, step: Math.min(to.step, reached.current) })
      if (!live.current.dirty) {
        setPlace({ step: 0, editing: false })
        return history.back()
      }
      push(now.current)
      live.current.onDoor()
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])

  // The first answer puts the first step before the door.
  useEffect(() => {
    if (dirty && !placeNow()) push({ step: 0, editing: false })
  }, [dirty])

  const go = useCallback((step: number, editing = false) => {
    if (!placeNow()) push({ step: 0, editing: false })
    reached.current = Math.max(reached.current, step)
    push({ step, editing })
    setPlace({ step, editing })
  }, [])

  /** Back to a step that was passed; while one answer is changed, the review stays right behind. */
  const back = useCallback((to: number) => {
    const { step, editing } = now.current
    if (!editing) return history.go(to - step)
    history.replaceState(null, '', address({ step: to, editing }))
    setPlace({ step: to, editing })
  }, [])

  return { ...place, go, back }
}
