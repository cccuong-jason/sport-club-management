'use client'

import type { MouseEvent, ReactNode } from 'react'

/** A phone's menu over the whole screen: a native modal dialog, so focus stays inside, Escape closes it and
 * focus returns to the button. The browser opens and closes it itself (`command`). */
export function Menu({
  label,
  open,
  close,
  bar,
  children,
}: {
  label: string
  open: string
  close: string
  /** The top bar again: the page behind is out of reach while the menu is open. */
  bar: ReactNode
  children: ReactNode
}) {
  /** For a browser that does not know `command` yet. */
  const old = () => !('commandForElement' in HTMLButtonElement.prototype)
  const dialog = (e: MouseEvent) =>
    document.getElementById('lp-menu') ?? (e.currentTarget as HTMLElement).closest('dialog')
  const show = (e: MouseEvent) => old() && (dialog(e) as HTMLDialogElement | null)?.showModal()
  const hide = (e: MouseEvent<HTMLDialogElement>) => {
    const pressed = e.target as Element
    if (pressed.closest('a') || (old() && pressed.closest('button'))) e.currentTarget.close()
  }
  const lines = (
    <>
      <i />
      <i />
      <i />
    </>
  )
  return (
    <>
      <button
        type="button"
        className="lp-burger"
        aria-haspopup="dialog"
        aria-label={open}
        onClick={show}
        {...{ command: 'show-modal', commandfor: 'lp-menu' }}
      >
        {lines}
      </button>
      <dialog id="lp-menu" className="lp-menu" aria-label={label} onClick={hide}>
        <div className="lp-head">
          {bar}
          <button
            type="button"
            className="lp-burger"
            data-open
            aria-label={close}
            {...{ command: 'close', commandfor: 'lp-menu' }}
          >
            {lines}
          </button>
        </div>
        {children}
      </dialog>
    </>
  )
}
