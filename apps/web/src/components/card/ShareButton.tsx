'use client'

import dynamic from 'next/dynamic'
import { useState, type ReactNode } from 'react'
import type { CardView } from './art'

const ShareCard = dynamic(
  () => import(/* webpackChunkName: "card" */ './ShareCard').then((m) => m.ShareCard),
  { ssr: false },
)

export function ShareButton({ card, children }: { card: CardView; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && <ShareCard card={card} onClose={() => setOpen(false)} />}
    </>
  )
}
