import { Check, ChevronRight } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { cn } from '@/lib/utils'

/*
 * The card's action once the viewer holds a place (owner decision, 23 Dec 2026): the place in
 * its colour ("You're in" in green) and "View game", one link to the game page, where leaving
 * is (ADR 0053). Plain markup with its words passed in, so the server card and the client join
 * button (right after a quick join) draw the same thing.
 */

export type HeldState = 'confirmed' | 'offered' | 'waitlisted' | 'requested'

/** Each held state's words, under `Match.status`. */
export const HELD_STATUS = {
  confirmed: 'joined',
  offered: 'offered',
  waitlisted: 'waitlisted',
  requested: 'requested',
} as const satisfies Record<HeldState, string>

// Opaque plates (styles/match.css): the card's court never shows through under status text.
const TONE: Record<HeldState, string> = {
  confirmed: 'plate-ok text-success',
  offered: 'plate-warn text-warning',
  waitlisted: 'bg-surface-strong text-foreground',
  requested: 'bg-surface-strong text-foreground',
}

export function JoinedAction({
  href,
  state,
  status,
  view,
  name,
}: {
  href: string
  state: HeldState
  /** The place in words: "You're in", "On the waitlist". */
  status: string
  /** "View game". */
  view: string
  /** The game in words, so a list of links is told apart by screen readers. */
  name: string
}) {
  return (
    <Link
      href={href}
      data-joined={state}
      className={cn(
        'group caps flex min-h-11 w-full items-center justify-between gap-3 px-4 text-sm',
        'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring',
        TONE[state],
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {state === 'confirmed' && <Check aria-hidden className="size-4 shrink-0" />}
        <span className="truncate">{status}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-foreground underline-offset-4 group-hover:underline">
        {view}
        <ChevronRight aria-hidden className="size-4" />
        <span className="sr-only">: {name}</span>
      </span>
    </Link>
  )
}
