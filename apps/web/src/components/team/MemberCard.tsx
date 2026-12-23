'use client'

import { lazy, Suspense, useState, useTransition, type CSSProperties } from 'react'
import { Check, Hourglass, Pencil, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { approveTransfer, requestLeaveClub, setStatus } from '@/app/[locale]/(main)/team/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Chip } from '@/components/ui/chip'
import { useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'
import { sportColors } from '@/lib/sport-art'
import type { TeamMember } from './types'

// Its own chunk: only an admin opens it.
const MemberDialog = lazy(() => import('./MemberDialog'))

export type RunAction = (
  fn: () => Promise<ActionResult>,
  confirmText?: string,
  after?: () => void,
) => void

/** Only the viewer's own row ever says anything but `going` (types.ts). */
const ANSWER = {
  going: { icon: Check, tone: 'ok' },
  pending: { icon: Hourglass, tone: 'warn' },
  absent: { icon: X, tone: 'neutral' },
} as const

/** The sports' colours, one per person: decoration that stays the same for a name. */
const HUES = ['football', 'badminton', 'volleyball', 'tennis', 'pickleball', 'basketball', 'futsal']
const hueOf = (name: string) =>
  HUES[[...name].reduce((n, c) => n + c.codePointAt(0)!, 0) % HUES.length]!

export function MemberCard({
  member,
  isAdmin,
  currentUserId,
}: {
  member: TeamMember
  isAdmin: boolean
  currentUserId: string
}) {
  const [editing, setEditing] = useState(false)
  const [pending, startTransition] = useTransition()
  const isSelf = member.userId === currentUserId
  const t = useTranslations('Team')
  const tRole = useTranslations('Shell.roles')
  const show = useActionToast()

  const run: RunAction = (fn, confirmText, after) => {
    if (confirmText && !confirm(confirmText)) return
    startTransition(async () => {
      const r = await fn()
      show(r)
      if (r.success) after?.()
    })
  }
  const approve = () => {
    const fd = new FormData()
    fd.append('userId', member.userId)
    fd.append('status', 'active')
    return setStatus(fd)
  }
  const facts = [
    member.role === 'admin' && tRole('admin'),
    member.position,
    member.status !== 'active' && t(`status.${member.status}`),
  ].filter(Boolean)

  return (
    <li className="person">
      <Avatar className="size-12" data-avatar>
        <AvatarFallback
          className="person-mark"
          style={sportColors(hueOf(member.name)) as CSSProperties}
        >
          {member.name.charAt(0).toUpperCase()}
        </AvatarFallback>
        {member.photoUrl && <AvatarImage src={member.photoUrl} alt="" />}
      </Avatar>
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-semibold">{member.name}</h3>
        {facts.length > 0 && (
          <p className="truncate text-sm text-muted-foreground">{facts.join(', ')}</p>
        )}
        {member.attendance && (
          <p className="mt-1.5" data-attendance={member.attendance}>
            <Chip small icon={ANSWER[member.attendance].icon} tone={ANSWER[member.attendance].tone}>
              {t(`attendance.${member.attendance}`)}
            </Chip>
          </p>
        )}
      </div>
      {isAdmin && (
        <button
          type="button"
          aria-label={t('card.editLabel', { name: member.name })}
          aria-haspopup="dialog"
          className="btn btn-ghost size-11 min-h-11 shrink-0 p-0"
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-[1.125rem]" aria-hidden />
        </button>
      )}
      {isAdmin && member.status === 'pending_approval' && (
        <button
          type="button"
          disabled={pending}
          className="btn btn-primary min-h-11 w-full"
          onClick={() => run(approve)}
        >
          {t('card.approve')}
        </button>
      )}
      {isAdmin && member.status === 'leaving' && (
        <button
          type="button"
          disabled={pending}
          className="btn btn-secondary min-h-11 w-full"
          onClick={() =>
            run(
              () => approveTransfer(member.userId),
              t('card.confirmApproveLeave', { name: member.name }),
            )
          }
        >
          {t('card.approveLeave')}
        </button>
      )}
      {isSelf && member.status === 'active' && !isAdmin && (
        <button
          type="button"
          disabled={pending}
          className="btn btn-secondary min-h-11 shrink-0 px-4"
          onClick={() => run(requestLeaveClub, t('card.confirmLeave'))}
        >
          {t('card.leave')}
        </button>
      )}
      {editing && (
        <Suspense>
          <MemberDialog
            member={member}
            isSelf={isSelf}
            pending={pending}
            run={run}
            onClose={() => setEditing(false)}
          />
        </Suspense>
      )}
    </li>
  )
}
