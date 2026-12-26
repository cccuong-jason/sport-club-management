'use client'

import { useEffect, useState } from 'react'

/**
 * While `waiting` for a page the server is sending again, renders once a second. React (the build
 * inside Next 15.5) can miss that the page has arrived and then never draws it; any update makes
 * it look again.
 */
export function useLookAgain(waiting: boolean) {
  const [, look] = useState(0)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => look((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [waiting])
}
