'use client'

import { useState, useTransition } from 'react'
import { Check, Crown, LogOut, Pencil, Shirt, Trash2, User } from 'lucide-react'
import { toast } from 'sonner'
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
import type { TeamMember } from './types'

const STATUS_LABEL: Record<TeamMember['status'], string> = {
  active: 'Hoạt động',
  inactive: 'Tạm ngưng',
  pending_approval: 'Chờ duyệt',
  leaving: 'Xin rời đội',
}

type Result = { success: boolean; message: string }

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

  const run = (fn: () => Promise<Result>, confirmText?: string, after?: () => void) => {
    if (confirmText && !confirm(confirmText)) return
    startTransition(async () => {
      const r = await fn()
      if (r.success) {
        toast.success(r.message)
        after?.()
      } else toast.error(r.message)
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
              {member.role === 'admin' ? 'Quản trị' : 'Thành viên'}
            </span>
            {member.status !== 'active' && (
              <span className="rounded-full border px-2 py-0.5 text-xs font-medium">
                {STATUS_LABEL[member.status]}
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
            onClick={() =>
              run(
                requestLeaveClub,
                'Rời CLB? Yêu cầu sẽ tự duyệt sau 7 ngày nếu quản trị viên chưa xử lý.',
              )
            }
          >
            <LogOut className="mr-1 h-4 w-4" aria-hidden /> Rời đội
          </Button>
        )}
        {isAdmin && member.status === 'pending_approval' && (
          <Button
            size="sm"
            disabled={pending}
            onClick={() => run(() => setStatus(form({ userId: member.userId, status: 'active' })))}
          >
            <Check className="mr-1 h-4 w-4" aria-hidden /> Duyệt
          </Button>
        )}
        {isAdmin && member.status === 'leaving' && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(() => approveTransfer(member.userId), `Duyệt cho ${member.name} rời CLB?`)
            }
          >
            Duyệt rời đội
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
            {member.role === 'admin' ? 'Bỏ quyền quản trị' : 'Cấp quyền quản trị'}
          </Button>
        )}
        {isAdmin && (
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <DialogTrigger asChild>
              <Button size="icon" variant="ghost" aria-label={`Sửa thông tin ${member.name}`}>
                <Pencil className="h-4 w-4" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Sửa thông tin thành viên</DialogTitle>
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
                  <Label htmlFor={`name-${member.userId}`}>Họ và tên</Label>
                  <Input
                    id={`name-${member.userId}`}
                    name="name"
                    defaultValue={member.name}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`pos-${member.userId}`}>Vị trí</Label>
                  <Input
                    id={`pos-${member.userId}`}
                    name="position"
                    defaultValue={member.position ?? ''}
                    placeholder="VD: Tiền đạo"
                  />
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={pending}>
                    Lưu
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
            aria-label={`Xoá ${member.name} khỏi CLB`}
            disabled={pending}
            onClick={() => run(() => removeMember(member.userId), `Xoá ${member.name} khỏi CLB?`)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  )
}
