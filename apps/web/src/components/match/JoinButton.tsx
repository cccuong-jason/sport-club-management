'use client'

import { useTranslations } from 'next-intl'
import { useId, useRef, useState } from 'react'
import { acceptMatchAction, joinGameAction } from '@/app/[locale]/(main)/games/actions'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'

export type JoinButtonProps = {
  target: { kind: 'game'; gameId: string } | { kind: 'match'; clubId: string; shareToken: string }
  label: string
  /** The game in words, so a list of buttons is told apart by screen readers. */
  name: string
  /** What the viewer agrees to; null joins at once. */
  confirm: { title: string; lines: string[]; positions: { id: string; label: string }[] } | null
}

/**
 * The card's one action. A free game takes the place at once; anything that costs money, needs
 * a position or commits a team asks first, in a native dialog that is empty until it opens (the
 * card itself never carries a price).
 */
export function JoinButton({ target, label, name, confirm }: JoinButtonProps) {
  const t = useTranslations('Match.confirm')
  const { pending, run } = useAction()
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(confirm?.positions[0]?.id ?? '')
  const titleId = useId()
  const go = () =>
    run(
      () =>
        target.kind === 'game'
          ? joinGameAction(target.gameId, { position })
          : acceptMatchAction(target.clubId, target.shareToken),
      () => {
        dialog.current?.close()
        router.refresh()
      },
    )
  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-haspopup={confirm ? 'dialog' : undefined}
        className="btn btn-primary w-full"
        onClick={() => {
          if (!confirm) return go()
          setOpen(true)
          dialog.current?.showModal()
        }}
      >
        <span className="line-clamp-2 break-words">{label}</span>
        <span className="sr-only">: {name}</span>
      </button>
      {confirm && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          className="sheet-dialog"
          onClose={() => setOpen(false)}
        >
          {open && (
            <div className="space-y-4 text-left">
              <h2 id={titleId} className="text-lg font-bold leading-snug">
                {confirm.title}
              </h2>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {confirm.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {confirm.positions.length > 0 && (
                <label className="block space-y-1.5 text-sm font-semibold">
                  <span>{t('position')}</span>
                  <select
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    className="h-11 w-full border border-input bg-background px-3 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {confirm.positions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={pending} className="btn btn-primary" onClick={go}>
                  {t('yes')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => dialog.current?.close()}
                >
                  {t('no')}
                </button>
              </div>
            </div>
          )}
        </dialog>
      )}
    </>
  )
}
