'use client'

import dynamic from 'next/dynamic'
import { useState } from 'react'
import type { CardView } from './art'

const ShareCard = dynamic(
  () => import(/* webpackChunkName: "card" */ './ShareCard').then((m) => m.ShareCard),
  { ssr: false },
)

export function ShareButton({ card, label }: { card: CardView; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <ShareCard card={card} onClose={() => setOpen(false)} />}
    </>
  )
}
