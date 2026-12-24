'use client'

import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  lazy,
  Suspense,
  useId,
  useOptimistic,
  useState,
  useTransition,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  acceptMatchAction,
  joinGameAction,
  leaveGameAction,
} from '@/app/[locale]/(main)/games/actions'
import { HELD_STATUS, HeldLink } from '@/components/games/JoinedAction'
import { outcomeOfCode, UNDO_MS, undoIsFree, type JoinOutcome } from '@/components/games/quick-join'
import type { Confirm } from './ConfirmDialog'
import { GameAction, type GameCount } from './GameAction'
import { useLookAgain } from '@/hooks/use-look-again'
import { useAction, useActionMessage } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'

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
  /** How full the game is, on the button. */
  count?: GameCount
  /** Under the label: how long is left. */
  note?: ReactNode
}

/**
 * The card's one action. A free game takes the place at once; anything that costs money, needs
 * a position or commits a team asks first, in a native dialog that is not there until it opens (the
 * card itself never carries a price).
 *
 * Joining a game is quick (ADR 0053): the card shows the place at once, the toast offers undo
 * while leaving is still free, and a refusal shows under the button, not only in a toast.
 */
export function JoinButton({ target, label, name, confirm, count, note }: JoinButtonProps) {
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
  // Until the refreshed card takes this button's place.
  useLookAgain(pending || settled !== null)

  const undo = (gameId: string) =>
    void leaveGameAction(gameId).then((r) => {
      if (!r.success) return void toast.error(message(r))
      toast.success(message(r))
      setSettled(null)
      router.refresh()
    })

  const joinGame = (g: GameTarget, position: string) =>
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
      <HeldLink
        href={`/games/${target.gameId}`}
        state={shown}
        status={t(`status.${HELD_STATUS[shown]}`)}
        name={`${t('viewGame')}: ${name}`}
        count={
          count && shown === 'confirmed' ? { ...count, taken: count.taken + 1, mine: 'in' } : count
        }
      />
    )

  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-haspopup={confirm ? 'dialog' : undefined}
        aria-describedby={error ? errorId : undefined}
        className="game-action"
        onClick={() => (confirm ? setOpen(true) : go())}
      >
        <GameAction count={count} note={note}>
          {label}
        </GameAction>
        <span className="sr-only">. {name}</span>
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
      {/* On the page, not in the card: the Games list hides a card once the map leaves its pitch,
          and an open dialog inside it would be hidden too, still blocking the page. */}
      {confirm &&
        open &&
        createPortal(
          <Suspense>
            <ConfirmDialog
              confirm={confirm}
              pending={pending}
              onYes={go}
              onClose={() => setOpen(false)}
            />
          </Suspense>,
          document.body,
        )}
    </>
  )
}
