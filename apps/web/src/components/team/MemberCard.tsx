'use client'

import { useState, useTransition } from 'react'
import { Check, Crown, LogOut, Pencil, Shirt, Trash2, User } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  approveTransfer,
  removeMember,
  requestLeaveClub,
  setRole,
  setStatus,
  updateMemberDetails,
} from '@/app/[locale]/(main)/team/actions'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'
import type { TeamMember } from './types'

export function MemberCard({
  member,
  isAdmin,
  currentUserId,
}: {
  member: TeamMember
  isAdmin: boolean
  currentUserId: string
}) {
  const [editOpen, setEditOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const isSelf = member.userId === currentUserId
  const t = useTranslations('Team')
  const tRole = useTranslations('Shell.roles')
  const show = useActionToast()

  const run = (fn: () => Promise<ActionResult>, confirmText?: string, after?: () => void) => {
    if (confirmText && !confirm(confirmText)) return
    startTransition(async () => {
      const r = await fn()
      show(r)
      if (r.success) after?.()
    })
  }
  const form = (fields: Record<string, string>) => {
    const fd = new FormData()
    for (const [k, v] of Object.entries(fields)) fd.append(k, v)
    return fd
  }

  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar className="h-11 w-11">
          {member.photoUrl && <AvatarImage src={member.photoUrl} alt="" />}
          <AvatarFallback className="bg-pitch font-bold text-pitch-foreground">
            {member.name.charAt(0).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate font-semibold">{member.name}</h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
              {member.role === 'admin' ? (
                <Crown className="h-3 w-3" aria-hidden />
              ) : (
                <User className="h-3 w-3" aria-hidden />
              )}
              {tRole(member.role === 'admin' ? 'admin' : 'member')}
            </span>
            {member.status !== 'active' && (
              <span className="rounded-full border px-2 py-0.5 text-xs font-medium">
                {t(`status.${member.status}`)}
              </span>
            )}
          </div>
          {member.position && (
            <p className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground">
              <Shirt className="h-3 w-3" aria-hidden /> {member.position}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isSelf && member.status === 'active' && !isAdmin && (
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => run(requestLeaveClub, t('card.confirmLeave'))}
          >
            <LogOut className="mr-1 h-4 w-4" aria-hidden /> {t('card.leave')}
          </Button>
        )}
        {isAdmin && member.status === 'pending_approval' && (
          <Button
            size="sm"
            disabled={pending}
            onClick={() => run(() => setStatus(form({ userId: member.userId, status: 'active' })))}
          >
            <Check className="mr-1 h-4 w-4" aria-hidden /> {t('card.approve')}
          </Button>
        )}
        {isAdmin && member.status === 'leaving' && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(
                () => approveTransfer(member.userId),
                t('card.confirmApproveLeave', { name: member.name }),
              )
            }
          >
            {t('card.approveLeave')}
          </Button>
        )}
        {isAdmin && member.status === 'active' && !isSelf && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              run(() =>
                setRole(
                  form({
                    userId: member.userId,
                    role: member.role === 'admin' ? 'member' : 'admin',
                  }),
                ),
              )
            }
          >
            {member.role === 'admin' ? t('card.revokeAdmin') : t('card.grantAdmin')}
          </Button>
        )}
        {isAdmin && (
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <DialogTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('card.editLabel', { name: member.name })}
              >
                <Pencil className="h-4 w-4" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('card.editTitle')}</DialogTitle>
              </DialogHeader>
              <form
                action={(fd) =>
                  run(
                    () => updateMemberDetails(fd),
                    undefined,
                    () => setEditOpen(false),
                  )
                }
                className="space-y-4"
              >
                <input type="hidden" name="userId" value={member.userId} />
                <div className="space-y-2">
                  <Label htmlFor={`name-${member.userId}`}>{t('card.name')}</Label>
                  <Input
                    id={`name-${member.userId}`}
                    name="name"
                    defaultValue={member.name}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`pos-${member.userId}`}>{t('card.position')}</Label>
                  <Input
                    id={`pos-${member.userId}`}
                    name="position"
                    defaultValue={member.position ?? ''}
                    placeholder={t('card.positionPlaceholder')}
                  />
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={pending}>
                    {t('card.save')}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
        {isAdmin && !isSelf && (
          <Button
            size="icon"
            variant="ghost"
            className="text-danger hover:text-danger"
            aria-label={t('card.removeLabel', { name: member.name })}
            disabled={pending}
            onClick={() =>
              run(() => removeMember(member.userId), t('card.confirmRemove', { name: member.name }))
            }
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  )
}
