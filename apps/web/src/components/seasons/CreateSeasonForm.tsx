'use client'

import { useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { createSeason } from '@/app/[locale]/(main)/seasons/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function CreateSeasonForm() {
  const ref = useRef<HTMLFormElement>(null)
  const [pending, start] = useTransition()
  return (
    <form
      ref={ref}
      action={(fd) =>
        start(async () => {
          const r = await createSeason(fd)
          if (r.success) {
            toast.success(r.message)
            ref.current?.reset()
          } else toast.error(r.message)
        })
      }
      className="grid gap-3 sm:grid-cols-4 sm:items-end"
    >
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="season-name">Tên mùa giải</Label>
        <Input id="season-name" name="name" placeholder="VD: Mùa xuân 2027" required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="season-start">Bắt đầu</Label>
        <Input id="season-start" name="startDate" type="date" required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="season-end">Kết thúc</Label>
        <Input id="season-end" name="endDate" type="date" required />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-start-4">
        Tạo mùa giải
      </Button>
    </form>
  )
}
