'use client'

import { useTransition, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import {
  approveTransfer,
  removeMember,
  requestLeaveClub,
  setRole,
  setStatus,
  updateMemberDetails,
} from '@/app/[locale]/(main)/team/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { useActionToast } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import type { ActionResult } from '@/lib/action-result'
import { fieldClass } from './field'
import type { TeamMember } from './types'

type Who = { userId: string; name: string }

/** One press, a question first where it cannot be undone. */
function Act({
  run,
  ask,
  after,
  look,
  children,
}: {
  run: () => Promise<ActionResult>
  ask?: string
  after?: () => void
  look: string
  children: ReactNode
}) {
  const [pending, start] = useTransition()
  const show = useActionToast()
  return (
    <button
      type="button"
      disabled={pending}
      className={`btn ${look}`}
      onClick={() => {
        if (ask && !confirm(ask)) return
        start(async () => {
          const r = await run()
          show(r)
          if (r.success) after?.()
        })
      }}
    >
      {children}
    </button>
  )
}

const form = (entries: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(entries)) fd.append(k, v)
  return fd
}

/** An admin's answer to a request to join or to leave. */
export function Approve({
  member,
  look,
}: {
  member: Who & Pick<TeamMember, 'status'>
  look: string
}) {
  const t = useTranslations('Team.card')
  const leaving = member.status === 'leaving'
  return (
    <Act
      look={look}
      ask={leaving ? t('confirmApproveLeave', { name: member.name }) : undefined}
      run={() =>
        leaving
          ? approveTransfer(member.userId)
          : setStatus(form({ userId: member.userId, status: 'active' }))
      }
    >
      {t(leaving ? 'approveLeave' : 'approve')}
      <span className="sr-only">: {member.name}</span>
    </Act>
  )
}

export function ChangeRole({ member }: { member: Who & Pick<TeamMember, 'role'> }) {
  const t = useTranslations('Team.card')
  const admin = member.role === 'admin'
  return (
    <Act
      look="btn-secondary btn-small"
      run={() => setRole(form({ userId: member.userId, role: admin ? 'member' : 'admin' }))}
    >
      {t(admin ? 'revokeAdmin' : 'grantAdmin')}
    </Act>
  )
}

export function Remove({ member }: { member: Who }) {
  const t = useTranslations('Team.card')
  const router = useRouter()
  return (
    <Act
      look="btn-danger"
      ask={t('confirmRemove', { name: member.name })}
      run={() => removeMember(member.userId)}
      after={() => router.replace('/team')}
    >
      {t('removeLabel', { name: member.name })}
    </Act>
  )
}

export function Leave() {
  const t = useTranslations('Team.card')
  return (
    <Act look="btn-danger" ask={t('confirmLeave')} run={requestLeaveClub}>
      {t('leave')}
    </Act>
  )
}

/** Name and position; a position the member chose themselves is only told. */
export function MemberForm({
  member,
}: {
  member: Pick<TeamMember, 'userId' | 'name' | 'position' | 'ownPosition'>
}) {
  const t = useTranslations('Team.card')
  return (
    <SheetForm action={updateMemberDetails} submit={t('save')}>
      <input type="hidden" name="userId" value={member.userId} />
      <Field label={t('name')}>
        <input name="name" defaultValue={member.name} required className={fieldClass} />
      </Field>
      {member.ownPosition ? (
        <>
          <input type="hidden" name="position" value={member.position ?? ''} />
          <p className="panel-note mt-0">{t('positionOwn', { position: member.ownPosition })}</p>
        </>
      ) : (
        <Field label={t('position')}>
          <input
            name="position"
            defaultValue={member.position ?? ''}
            placeholder={t('positionPlaceholder')}
            className={fieldClass}
          />
        </Field>
      )}
    </SheetForm>
  )
}
