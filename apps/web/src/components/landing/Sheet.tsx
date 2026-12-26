'use client'

import { useId, type ReactNode, type Ref } from 'react'
import { Icon } from '@/components/icons/Icon'

/*
 * The answers to one question (ADR 0066; CSS in styles/landing.css): up from the lower edge on a
 * phone, in the middle of a wide screen. A native modal <dialog>: focus stays inside, Escape and a
 * press beside it close it, and focus goes back to the button. The button opens it by `opens`, which
 * the browser does itself, so it works before and without our JavaScript.
 */

/** For the button: which sheet it opens. */
export const opens = (id: string) => ({
  'aria-haspopup': 'dialog' as const,
  command: 'show-modal',
  commandfor: id,
})

export function Sheet({
  id,
  ref,
  title,
  close,
  children,
}: {
  id: string
  ref?: Ref<HTMLDialogElement>
  title: string
  /** The word on the way out; without it `children` bring their own. */
  close?: string
  children: ReactNode
}) {
  const name = useId()
  return (
    <dialog
      ref={ref}
      id={id}
      className="sheet"
      aria-labelledby={name}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div>
        <h2 id={name}>{title}</h2>
        {close && (
          <form method="dialog">
            <button type="submit" aria-label={close}>
              <Icon name="close" />
            </button>
          </form>
        )}
        {children}
      </div>
    </dialog>
  )
}
