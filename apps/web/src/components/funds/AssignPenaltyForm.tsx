'use client'

import { useRef } from 'react'
import { assignPenalty } from '@/app/[locale]/(main)/funds/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'
import { useAction } from './useAction'

export function AssignPenaltyForm({ members }: { members: MemberOption[] }) {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
  return (
    <form
      ref={ref}
      action={(fd) =>
        run(
          () => assignPenalty(fd),
          () => ref.current?.reset(),
        )
      }
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
    >
      <div className="space-y-1">
        <Label htmlFor="pen-user">Thành viên</Label>
        <select
          id="pen-user"
          name="userId"
          required
          defaultValue=""
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="" disabled>
            Chọn thành viên
          </option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="pen-reason">Lý do</Label>
        <Input id="pen-reason" name="reason" placeholder="VD: Đi muộn" required />
      </div>
      <MoneyField id="pen-amount" />
      <div className="space-y-1">
        <Label htmlFor="pen-due">Hạn nộp (mặc định 7 ngày)</Label>
        <Input id="pen-due" name="dueDate" type="date" />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-span-2 lg:col-span-4 lg:w-fit">
        Ghi phạt
      </Button>
    </form>
  )
}
