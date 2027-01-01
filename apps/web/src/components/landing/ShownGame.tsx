'use client'

import { createContext, useContext } from 'react'

/** The game whose card the city shows, in words: "19:00 tomorrow, District 1". */
export const Shown = createContext<string | null>(null)

/** That game once more, further down. Nothing without one. */
export function ShownGame() {
  const game = useContext(Shown)
  return game && <p className="lp-where">{game}</p>
}
