'use client'

import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { lazy, Suspense, useId, useOptimistic, useState, useTransition } from 'react'
import { toast } from 'sonner'
import {
  acceptMatchAction,
  joinGameAction,
  leaveGameAction,
} from '@/app/[locale]/(main)/games/actions'
import { HELD_STATUS, JoinedAction } from '@/components/games/JoinedAction'
import { outcomeOfCode, UNDO_MS, undoIsFree, type JoinOutcome } from '@/components/games/quick-join'
import type { Confirm } from './ConfirmDialog'
import { useAction, useActionMessage } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'

// Its own chunk: most visits never open it.
const ConfirmDialog = lazy(() => import('./ConfirmDialog'))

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
  confirm: Confirm | null
  /** On a match card: the sport's deep colour, with `note` on the right. */
  onCard?: boolean
  /** Places left, or the time left (`dot`). */
  note?: { label: string; dot?: boolean } | null
  /**
   * Tells the parent about the place: at once when the viewer joins (`settled` false), again when
   * core agrees, and null when it refuses or the join is undone.
   */
  onOutcome?: (outcome: JoinOutcome | null, settled: boolean) => void
}

/**
 * The card's one action. A free game takes the place at once; anything that costs money, needs
 * a position or commits a team asks first, in a native dialog that is not there until it opens (the
 * card itself never carries a price).
 *
 * Joining a game is quick (ADR 0053): the card shows the place at once, the toast offers undo
 * while leaving is still free, and a refusal shows under the button, not only in a toast.
 */
export function JoinButton({
  target,
  label,
  name,
  confirm,
  onCard = false,
  note = null,
  onOutcome,
}: JoinButtonProps) {
  const t = useTranslations('Match')
  const message = useActionMessage()
  const accept = useAction()
  const [joining, start] = useTransition()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set when core said yes; the refreshed card then draws the same place itself.
  const [settled, setSettled] = useState<JoinOutcome | null>(null)
  const [optimistic, setOptimistic] = useOptimistic<JoinOutcome | null>(null)
  const errorId = useId()
  const pending = joining || accept.pending

  const undo = (gameId: string) =>
    void leaveGameAction(gameId).then((r) => {
      if (!r.success) return void toast.error(message(r))
      toast.success(message(r))
      setSettled(null)
      onOutcome?.(null, true)
      router.refresh()
    })

  const joinGame = (g: GameTarget, position: string) =>
    start(async () => {
      setError(null)
      setOptimistic(g.outcome)
      onOutcome?.(g.outcome, false)
      const r = await joinGameAction(g.gameId, { position })
      if (!r.success) {
        onOutcome?.(null, true)
        return setError(message(r))
      }
      const outcome = outcomeOfCode(r.code)
      setSettled(outcome)
      const free = undoIsFree(outcome, g.leaveFreeUntil, new Date())
      toast.success(message(r), {
        duration: UNDO_MS,
        description: free ? undefined : t('quick.lateNote'),
        action: free ? { label: t('quick.undo'), onClick: () => undo(g.gameId) } : undefined,
      })
      onOutcome?.(outcome, true)
      router.refresh()
    })

  const go = (position = '') => {
    if (target.kind === 'game') {
      setOpen(false)
      return joinGame(target, position)
    }
    accept.run(
      () => acceptMatchAction(target.clubId, target.shareToken),
      () => {
        setOpen(false)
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
        className={cn('btn w-full', onCard ? 'btn-tone' : 'btn-primary')}
        onClick={() => (confirm ? setOpen(true) : go())}
      >
        <span className="line-clamp-2 break-words">{label}</span>
        <span className="sr-only">: {name}</span>
        {note && (
          <small className="flex shrink-0 items-center gap-1.5" data-card-status>
            {note.dot && (
              <span aria-hidden data-dot className="blink size-1.5 rounded-full bg-current" />
            )}
            {note.label}
          </small>
        )}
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
      {confirm && open && (
        <Suspense>
          <ConfirmDialog
            confirm={confirm}
            pending={pending}
            onYes={go}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  )
}
