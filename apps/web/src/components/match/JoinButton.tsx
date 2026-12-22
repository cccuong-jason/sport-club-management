'use client'

import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useOptimistic, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import {
  acceptMatchAction,
  joinGameAction,
  leaveGameAction,
} from '@/app/[locale]/(main)/games/actions'
import { HELD_STATUS, JoinedAction } from '@/components/games/JoinedAction'
import { outcomeOfCode, UNDO_MS, undoIsFree, type JoinOutcome } from '@/components/games/quick-join'
import { useAction, useActionMessage } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'

type GameTarget = {
  kind: 'game'
  gameId: string
  /** What the join should give, shown at once while core decides (ADR 0053). */
  outcome: JoinOutcome
  /** Leaving a held place after this is a late leave: undo is free only before it. */
  leaveFreeUntil: string
}

export type JoinButtonProps = {
  target: GameTarget | { kind: 'match'; clubId: string; shareToken: string }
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
 *
 * Joining a game is quick (ADR 0053): the card shows the place at once, the toast offers undo
 * while leaving is still free, and a refusal shows under the button, not only in a toast.
 */
export function JoinButton({ target, label, name, confirm }: JoinButtonProps) {
  const t = useTranslations('Match')
  const message = useActionMessage()
  const accept = useAction()
  const [joining, start] = useTransition()
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(confirm?.positions[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  // Set when core said yes; the refreshed card then draws the same place itself.
  const [settled, setSettled] = useState<JoinOutcome | null>(null)
  const [optimistic, setOptimistic] = useOptimistic<JoinOutcome | null>(null)
  const titleId = useId()
  const errorId = useId()
  const pending = joining || accept.pending

  const close = () => dialog.current?.close()

  const undo = (gameId: string) =>
    void leaveGameAction(gameId).then((r) => {
      if (!r.success) return void toast.error(message(r))
      toast.success(message(r))
      setSettled(null)
      router.refresh()
    })

  const joinGame = (g: GameTarget) =>
    start(async () => {
      setError(null)
      setOptimistic(g.outcome)
      const r = await joinGameAction(g.gameId, { position })
      if (!r.success) return setError(message(r))
      const outcome = outcomeOfCode(r.code)
      setSettled(outcome)
      const free = undoIsFree(outcome, g.leaveFreeUntil, new Date())
      toast.success(message(r), {
        duration: UNDO_MS,
        description: free ? undefined : t('quick.lateNote'),
        action: free ? { label: t('quick.undo'), onClick: () => undo(g.gameId) } : undefined,
      })
      router.refresh()
    })

  const go = () => {
    if (target.kind === 'game') {
      close()
      return joinGame(target)
    }
    accept.run(
      () => acceptMatchAction(target.clubId, target.shareToken),
      () => {
        close()
        router.refresh()
      },
    )
  }

  // The place at once, drawn as the card draws it after the refresh: it stays in the feed.
  const shown = optimistic ?? settled
  if (shown && target.kind === 'game')
    return (
      <JoinedAction
        href={`/games/${target.gameId}`}
        state={shown}
        status={t(`status.${HELD_STATUS[shown]}`)}
        view={t('viewGame')}
        name={name}
      />
    )

  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-haspopup={confirm ? 'dialog' : undefined}
        aria-describedby={error ? errorId : undefined}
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
      {error && (
        <p
          id={errorId}
          role="alert"
          className="mt-2 flex items-start gap-1.5 text-left text-sm text-danger"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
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
                  <span>{t('confirm.position')}</span>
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
                  {t('confirm.yes')}
                </button>
                <button type="button" className="btn btn-secondary" onClick={close}>
                  {t('confirm.no')}
                </button>
              </div>
            </div>
          )}
        </dialog>
      )}
    </>
  )
}
