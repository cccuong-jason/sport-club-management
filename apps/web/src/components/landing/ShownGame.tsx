'use client'

import { createContext, useContext } from 'react'

/** A game that lacks exactly one player, in words: "19:00, District 1". */
export const Shown = createContext<string | null>(null)

/** When and where the team scene plays. Nothing when no game lacks just one player. */
export function ShownGame() {
  const game = useContext(Shown)
  return game && <p className="lp-where">{game}</p>
}
