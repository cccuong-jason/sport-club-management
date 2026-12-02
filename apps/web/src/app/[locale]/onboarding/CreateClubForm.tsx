'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SPORT_LABELS } from '@/lib/format'
import { createClubAction } from './actions'

export function CreateClubForm({ onBack }: { onBack: () => void }) {
  const [pending, start] = useTransition()
  return (
    <form
      action={(fd) =>
        start(async () => {
          const r = await createClubAction(fd)
          if (r && !r.success) toast.error(r.message)
        })
      }
      className="space-y-4 rounded-xl border bg-card p-6 text-left"
    >
      <div className="space-y-1">
        <Label htmlFor="club-name">Tên CLB</Label>
        <Input id="club-name" name="name" placeholder="VD: FC Bến Nghé" required minLength={3} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="club-sport">Môn thể thao</Label>
        <select
          id="club-sport"
          name="sport"
          required
          defaultValue="football"
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {Object.entries(SPORT_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="club-desc">Giới thiệu (tuỳ chọn)</Label>
        <Input id="club-desc" name="description" placeholder="Đá sân 7 tối thứ 3, quận 1" />
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          Quay lại
        </Button>
        <Button type="submit" disabled={pending} className="flex-1">
          {pending ? 'Đang tạo...' : 'Tạo CLB'}
        </Button>
      </div>
    </form>
  )
}
