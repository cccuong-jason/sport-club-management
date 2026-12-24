'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  ArrowLeftRight,
  CircleCheck,
  CircleX,
  Lock,
  LockOpen,
  LogOut,
  Share2,
  UserPlus,
} from 'lucide-react'
import {
  confirmPlaceAction,
  gameAction,
  joinGameAction,
  leaveGameAction,
  placeAction,
} from '@/app/[locale]/(main)/games/actions'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'
import { buttonStyles } from './button-styles'

/*
 * The buttons of a game's page (ADR 0053). Each calls one server action, shows its result as a
 * toast and refreshes the page; labels and the confirmation steps come from the server page.
 */

function useRun() {
  const { pending, run } = useAction()
  const router = useRouter()
  return {
    pending,
    go: (fn: Parameters<typeof run>[0]) => run(fn, () => router.refresh()),
  }
}

/** On the hero: join, ask to join or join the waitlist; a positioned fill-in asks for a position first. */
export function JoinButton({
  gameId,
  label,
  note,
  shareToken,
  positions,
}: {
  gameId: string
  label: string
  /** "3 places left", on the button's right. */
  note?: string
  shareToken?: string
  /** Open positions to pick from (fill-in by position), with their labels. */
  positions?: { id: string; label: string }[]
}) {
  const t = useTranslations('GameDetail')
  const { pending, go } = useRun()
  const [position, setPosition] = useState(positions?.[0]?.id ?? '')
  return (
    <form
      className="hero-join"
      action={() =>
        go(async () => {
          const r = await joinGameAction(gameId, { position, shareToken })
          // Only a confirmed place: not a request, not the waitlist. Nothing waits for it.
          if (r.success && r.code === 'gamesJoined')
            void import('@/components/brand/rig').then(
              (m) => m.celebrateJoin(),
              () => {},
            )
          return r
        })
      }
    >
      {positions && positions.length > 0 && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t('position')}
          <select
            value={position}
            onChange={(e) => setPosition(e.target.value)}
            className="h-[3.375rem] rounded-lg border-0 bg-surface px-3.5 text-base text-foreground focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-current"
          >
            {positions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" disabled={pending} className="btn btn-light">
        <UserPlus aria-hidden className="size-4" />
        {label}
        {note && <small>{note}</small>}
      </button>
    </form>
  )
}

/**
 * Leave (or withdraw, or pass on an offer). A late leave counts on the player's reliability,
 * so it asks once more, saying so.
 */
export function LeaveButton({
  gameId,
  label,
  confirm,
}: {
  gameId: string
  label: string
  /** Shown before leaving for real; null leaves at once. */
  confirm: { message: string; action: string } | null
}) {
  const t = useTranslations('GameDetail')
  const { pending, go } = useRun()
  const [asking, setAsking] = useState(false)
  if (asking && confirm)
    return (
      <div role="alert" className="space-y-2 rounded-lg bg-warning/15 p-3">
        <p className="text-sm">{confirm.message}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            className={buttonStyles.danger}
            onClick={() => go(() => leaveGameAction(gameId))}
          >
            {confirm.action}
          </button>
          <button type="button" className={buttonStyles.secondary} onClick={() => setAsking(false)}>
            {t('keepPlace')}
          </button>
        </div>
      </div>
    )
  return (
    <button
      type="button"
      disabled={pending}
      className={buttonStyles.secondary}
      onClick={() => (confirm ? setAsking(true) : go(() => leaveGameAction(gameId)))}
    >
      <LogOut aria-hidden className="size-4" />
      {label}
    </button>
  )
}

export function ConfirmButton({ gameId, label }: { gameId: string; label: string }) {
  const { pending, go } = useRun()
  return (
    <button
      type="button"
      disabled={pending}
      className={buttonStyles.primary}
      onClick={() => go(() => confirmPlaceAction(gameId))}
    >
      <CircleCheck aria-hidden className="size-4" />
      {label}
    </button>
  )
}

type PlaceOp = 'accept' | 'remove' | 'paid' | 'unpaid' | 'noShow'

/** The organiser's buttons on one place; `label` names the player for screen readers. */
export function PlaceButtons({
  gameId,
  placeId,
  ops,
}: {
  gameId: string
  placeId: string
  ops: { op: PlaceOp; label: string; aria: string }[]
}) {
  const { pending, go } = useRun()
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {ops.map((o) => (
        <button
          key={o.op}
          type="button"
          aria-label={o.aria}
          disabled={pending}
          className={cn(
            o.op === 'accept' || o.op === 'paid' ? buttonStyles.primary : buttonStyles.secondary,
            buttonStyles.small,
          )}
          onClick={() => go(() => placeAction(gameId, placeId, o.op))}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

type GameOp = 'lock' | 'unlock' | 'cancel' | 'requestMode' | 'instantMode'

/** The organiser's controls for the whole game; cancelling asks once more. */
export function GameControls({
  gameId,
  ops,
  cancel,
}: {
  gameId: string
  ops: { op: Exclude<GameOp, 'cancel'>; label: string }[]
  cancel: { label: string; message: string; action: string } | null
}) {
  const t = useTranslations('GameDetail')
  const { pending, go } = useRun()
  const [asking, setAsking] = useState(false)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {ops.map((o) => (
          <button
            key={o.op}
            type="button"
            disabled={pending}
            className={buttonStyles.secondary}
            onClick={() => go(() => gameAction(gameId, o.op))}
          >
            {o.op === 'lock' ? (
              <Lock aria-hidden className="size-4" />
            ) : o.op === 'unlock' ? (
              <LockOpen aria-hidden className="size-4" />
            ) : (
              <ArrowLeftRight aria-hidden className="size-4" />
            )}
            {o.label}
          </button>
        ))}
        {cancel && !asking && (
          <button type="button" className={buttonStyles.danger} onClick={() => setAsking(true)}>
            <CircleX aria-hidden className="size-4" />
            {cancel.label}
          </button>
        )}
      </div>
      {cancel && asking && (
        <div role="alert" className="space-y-2 rounded-lg bg-danger/10 p-3">
          <p className="text-sm">{cancel.message}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              className={buttonStyles.danger}
              onClick={() => go(() => gameAction(gameId, 'cancel'))}
            >
              {cancel.action}
            </button>
            <button
              type="button"
              className={buttonStyles.secondary}
              onClick={() => setAsking(false)}
            >
              {t('keepGame')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Copies the game's share link (unlisted games are reached only through it). */
export function ShareLink({ url, label, copied }: { url: string; label: string; copied: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={buttonStyles.secondary}
      onClick={() =>
        void navigator.clipboard.writeText(url).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 2000)
        })
      }
    >
      <Share2 aria-hidden className="size-4" />
      <span aria-live="polite">{done ? copied : label}</span>
    </button>
  )
}
