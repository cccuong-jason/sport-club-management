'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef } from 'react'
import { removeMember, setRole, updateMemberDetails } from '@/app/[locale]/(main)/team/actions'
import { fieldClass } from './field'
import type { RunAction } from './MemberCard'
import type { TeamMember } from './types'

/** What an admin can change about a member: details, admin rights, removal. A native dialog. */
export default function MemberDialog({
  member,
  isSelf,
  pending,
  run,
  onClose,
}: {
  member: TeamMember
  isSelf: boolean
  pending: boolean
  run: RunAction
  onClose: () => void
}) {
  const t = useTranslations('Team.card')
  const tCommon = useTranslations('Common')
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const close = () => dialog.current?.close()
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])

  const changeRole = () => {
    const fd = new FormData()
    fd.append('userId', member.userId)
    fd.append('role', member.role === 'admin' ? 'member' : 'admin')
    return setRole(fd)
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} className="sheet-dialog" onClose={onClose}>
      <h2 id={titleId} className="mb-4 font-heading text-xl">
        {t('editTitle')}
      </h2>
      <form
        action={(fd) => run(() => updateMemberDetails(fd), undefined, close)}
        className="space-y-4"
      >
        <input type="hidden" name="userId" value={member.userId} />
        <label className="block space-y-1.5 font-medium">
          <span>{t('name')}</span>
          <input name="name" defaultValue={member.name} required className={fieldClass} />
        </label>
        {member.ownPosition ? (
          <>
            <input type="hidden" name="position" value={member.position ?? ''} />
            <p className="text-muted-foreground">
              {t('positionOwn', { position: member.ownPosition })}
            </p>
          </>
        ) : (
          <label className="block space-y-1.5 font-medium">
            <span>{t('position')}</span>
            <input
              name="position"
              defaultValue={member.position ?? ''}
              placeholder={t('positionPlaceholder')}
              className={fieldClass}
            />
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="submit" disabled={pending} className="btn btn-primary">
            {t('save')}
          </button>
          <button type="button" className="btn btn-secondary" onClick={close}>
            {tCommon('cancel')}
          </button>
        </div>
      </form>
      {!isSelf && (
        <div className="mt-2 grid gap-2">
          {member.status === 'active' && (
            <button
              type="button"
              disabled={pending}
              className="btn btn-secondary"
              onClick={() => run(changeRole, undefined, close)}
            >
              {member.role === 'admin' ? t('revokeAdmin') : t('grantAdmin')}
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            className="btn btn-ghost text-danger"
            onClick={() =>
              run(
                () => removeMember(member.userId),
                t('confirmRemove', { name: member.name }),
                close,
              )
            }
          >
            {t('removeLabel', { name: member.name })}
          </button>
        </div>
      )}
    </dialog>
  )
}
