'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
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
import { JOIN_FORM, buttonStyles } from './button-styles'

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

/**
 * In the dock: join, ask to join or join the waitlist. Where a position is asked for, its field stands in
 * the line-up's panel and belongs to this form (`JOIN_FORM`).
 */
export function JoinButton({
  gameId,
  label,
  shareToken,
}: {
  gameId: string
  label: string
  shareToken?: string
}) {
  const { pending, go } = useRun()
  return (
    <form
      id={JOIN_FORM}
      action={(data) =>
        go(() =>
          joinGameAction(gameId, { position: String(data.get('position') ?? ''), shareToken }),
        )
      }
    >
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {label}
      </button>
    </form>
  )
}

/** Asks once more before something that cannot be taken back. */
function Sure({
  message,
  action,
  keep,
  pending,
  onSure,
  onKeep,
}: {
  message: string
  action: string
  keep: string
  pending: boolean
  onSure: () => void
  onKeep: () => void
}) {
  return (
    <div role="alert" className="panel space-y-3 text-foreground">
      <p>{message}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonStyles.quiet} onClick={onKeep}>
          {keep}
        </button>
        <button type="button" disabled={pending} className={buttonStyles.danger} onClick={onSure}>
          {action}
        </button>
      </div>
    </div>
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
  last = false,
}: {
  gameId: string
  label: string
  /** Shown before leaving for real; null leaves at once. */
  confirm: { message: string; action: string } | null
  /** At the end of the page, where giving up a place one has stands. */
  last?: boolean
}) {
  const t = useTranslations('GameDetail')
  const { pending, go } = useRun()
  const [asking, setAsking] = useState(false)
  if (asking && confirm)
    return (
      <Sure
        message={confirm.message}
        action={confirm.action}
        keep={t('keepPlace')}
        pending={pending}
        onSure={() => go(() => leaveGameAction(gameId))}
        onKeep={() => setAsking(false)}
      />
    )
  return (
    <button
      type="button"
      disabled={pending}
      className={cn(last ? buttonStyles.danger : buttonStyles.secondary, last && 'page-last')}
      onClick={() => (confirm ? setAsking(true) : go(() => leaveGameAction(gameId)))}
    >
      <Icon name="leave" className="size-4" />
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
      <Icon name="confirmed" className="size-4" />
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
            o.op === 'accept' || o.op === 'paid' ? buttonStyles.secondary : buttonStyles.quiet,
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

type GameOp = 'lock' | 'unlock' | 'requestMode' | 'instantMode'
const OP_ICON = {
  lock: 'lock',
  unlock: 'unlock',
  requestMode: 'swap',
  instantMode: 'swap',
} as const

/** The organiser's controls for the whole game. */
export function GameControls({
  gameId,
  ops,
}: {
  gameId: string
  ops: { op: GameOp; label: string }[]
}) {
  const { pending, go } = useRun()
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {ops.map((o) => (
        <button
          key={o.op}
          type="button"
          disabled={pending}
          className={cn(buttonStyles.secondary, buttonStyles.small)}
          onClick={() => go(() => gameAction(gameId, o.op))}
        >
          <Icon name={OP_ICON[o.op]} className="size-4" />
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Calls the whole game off, after asking once more. */
export function CancelGame({
  gameId,
  label,
  message,
  action,
}: {
  gameId: string
  label: string
  message: string
  action: string
}) {
  const t = useTranslations('GameDetail')
  const { pending, go } = useRun()
  const [asking, setAsking] = useState(false)
  if (asking)
    return (
      <Sure
        message={message}
        action={action}
        keep={t('keepGame')}
        pending={pending}
        onSure={() => go(() => gameAction(gameId, 'cancel'))}
        onKeep={() => setAsking(false)}
      />
    )
  return (
    <button
      type="button"
      className={cn(buttonStyles.danger, 'page-last')}
      onClick={() => setAsking(true)}
    >
      <Icon name="cancelled" className="size-4" />
      {label}
    </button>
  )
}

/** Copies a text somebody has to type elsewhere, such as the note of a transfer. */
export function CopyButton({
  text,
  label,
  aria,
  copied,
}: {
  text: string
  label: string
  aria: string
  copied: string
}) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setDone(true)
    setTimeout(() => setDone(false), 2000)
  }
  return (
    <button
      type="button"
      aria-label={done ? undefined : aria}
      className={cn(buttonStyles.secondary, buttonStyles.small)}
      onClick={() => void copy().catch(() => {})}
    >
      {done && <Icon name="check" className="size-4" />}
      <span aria-live="polite">{done ? copied : label}</span>
    </button>
  )
}

/** Hands the game's link to the phone's own share sheet; without one it copies the link. */
export function ShareButton({
  url,
  title,
  label,
  copied,
  icon = false,
  className,
}: {
  /** A path of this site; the address in front of it is the browser's. */
  url: string
  title: string
  label: string
  copied: string
  /** Only the icon, with the label for screen readers. */
  icon?: boolean
  className: string
}) {
  const [done, setDone] = useState(false)
  const share = async () => {
    const link = { title, url: new URL(url, location.origin).href }
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.(link))
      return void navigator.share(link).catch(() => {}) // Closed without sharing.
    await navigator.clipboard.writeText(link.url)
    setDone(true)
    setTimeout(() => setDone(false), 2000)
  }
  return (
    <button type="button" className={className} onClick={() => void share().catch(() => {})}>
      <Icon name={done ? 'check' : 'share'} className="size-5" />
      <span aria-live="polite" className={icon ? 'sr-only' : undefined}>
        {done ? copied : label}
      </span>
    </button>
  )
}
